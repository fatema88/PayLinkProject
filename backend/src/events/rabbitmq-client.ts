import { randomUUID } from 'node:crypto';
import amqp, {
  type Channel,
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
} from 'amqplib';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { EventEnvelope } from './event-contracts';

const EVENTS_EXCHANGE = 'paylink.events';
const RETRY_EXCHANGE = 'paylink.retry';
const DEAD_EXCHANGE = 'paylink.dead';
const RETRY_DELAY_MS = 5_000;
const MAX_CONSUMER_RETRIES = 3;

@Injectable()
export class RabbitMqClient implements OnModuleDestroy {
  private readonly logger = new Logger(RabbitMqClient.name);
  private connection: ChannelModel | undefined;
  private publisher: ConfirmChannel | undefined;
  private connecting: Promise<ChannelModel> | undefined;
  private publisherReady: Promise<ConfirmChannel> | undefined;
  private closing = false;
  private readonly consumerChannels = new Set<Channel>();

  async publish(event: EventEnvelope): Promise<void> {
    const channel = await this.getPublisher();
    await this.publishConfirmed(
      channel,
      EVENTS_EXCHANGE,
      event.type,
      Buffer.from(JSON.stringify(event)),
      {
        persistent: true,
        contentType: 'application/json',
        messageId: event.id,
        timestamp: Date.parse(event.occurredAt),
      },
    );
  }

  async consume(
    queueName: string,
    routingKey: string,
    handler: (event: EventEnvelope) => Promise<void>,
  ): Promise<void> {
    while (!this.closing) {
      try {
        const connection = await this.getConnection();
        const channel = await connection.createChannel();
        this.consumerChannels.add(channel);
        channel.on('error', (error: Error) => {
          this.logger.warn(
            `RabbitMQ consumer channel ${queueName} error: ${error.name}.`,
          );
        });
        channel.on('close', () => this.consumerChannels.delete(channel));
        await channel.prefetch(1);
        await channel.assertExchange(EVENTS_EXCHANGE, 'topic', {
          durable: true,
        });
        await channel.assertExchange(RETRY_EXCHANGE, 'direct', {
          durable: true,
        });
        await channel.assertExchange(DEAD_EXCHANGE, 'direct', {
          durable: true,
        });
        await channel.assertQueue(queueName, { durable: true });
        await channel.bindQueue(queueName, EVENTS_EXCHANGE, routingKey);
        await channel.assertQueue(`${queueName}.retry`, {
          durable: true,
          arguments: {
            'x-message-ttl': RETRY_DELAY_MS,
            'x-dead-letter-exchange': EVENTS_EXCHANGE,
            'x-dead-letter-routing-key': routingKey,
          },
        });
        await channel.bindQueue(
          `${queueName}.retry`,
          RETRY_EXCHANGE,
          queueName,
        );
        await channel.assertQueue(`${queueName}.dead`, { durable: true });
        await channel.bindQueue(
          `${queueName}.dead`,
          DEAD_EXCHANGE,
          queueName,
        );
        await channel.consume(queueName, (message) => {
          if (message) {
            void this.handleMessage(channel, queueName, message, handler);
          }
        });
        await new Promise<void>((resolve) => {
          channel.once('close', resolve);
          connection.once('close', resolve);
        });
      } catch (error) {
        if (!this.closing) {
          this.logger.warn(
            `RabbitMQ consumer ${queueName} will reconnect after ${errorName(error)}.`,
          );
          await delay(RETRY_DELAY_MS);
        }
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    await Promise.all(
      [...this.consumerChannels].map(async (channel) => {
        await channel.close().catch(() => undefined);
      }),
    );
    if (this.publisher) {
      await this.publisher.close().catch(() => undefined);
      this.publisher = undefined;
    }
    if (this.connection) {
      await this.connection.close().catch(() => undefined);
      this.connection = undefined;
    }
  }

  private async handleMessage(
    channel: Channel,
    queueName: string,
    message: ConsumeMessage,
    handler: (event: EventEnvelope) => Promise<void>,
  ): Promise<void> {
    try {
      const event = parseEvent(message.content);
      await handler(event);
      channel.ack(message);
    } catch (error) {
      const retries = retryCount(message);
      try {
        const publisher = await this.getPublisher();
        const targetExchange =
          retries < MAX_CONSUMER_RETRIES ? RETRY_EXCHANGE : DEAD_EXCHANGE;
        const targetKey = queueName;
        const headers = {
          ...message.properties.headers,
          'x-paylink-retry-count': retries + 1,
        };
        await this.publishConfirmed(
          publisher,
          targetExchange,
          targetKey,
          message.content,
          {
            persistent: true,
            contentType: message.properties.contentType,
            messageId: message.properties.messageId ?? randomUUID(),
            headers,
          },
        );
        channel.ack(message);
        if (retries >= MAX_CONSUMER_RETRIES) {
          this.logger.error(
            `RabbitMQ message moved to ${queueName}.dead after retries; error=${errorName(error)}.`,
          );
        } else {
          this.logger.warn(
            `RabbitMQ message for ${queueName} scheduled for retry ${retries + 1}; error=${errorName(error)}.`,
          );
        }
      } catch (publishError) {
        this.logger.error(
          `RabbitMQ retry scheduling failed for ${queueName}; error=${errorName(publishError)}.`,
        );
        channel.nack(message, false, true);
      }
    }
  }

  private async getPublisher(): Promise<ConfirmChannel> {
    if (this.publisher) {
      return this.publisher;
    }
    if (!this.publisherReady) {
      this.publisherReady = this.getConnection()
        .then(async (connection) => {
          const channel = await connection.createConfirmChannel();
          channel.on('error', (error: Error) => {
            this.logger.warn(`RabbitMQ publisher channel error: ${error.name}.`);
          });
          await channel.assertExchange(EVENTS_EXCHANGE, 'topic', {
            durable: true,
          });
          await channel.assertExchange(RETRY_EXCHANGE, 'direct', {
            durable: true,
          });
          await channel.assertExchange(DEAD_EXCHANGE, 'direct', {
            durable: true,
          });
          this.publisher = channel;
          channel.on('close', () => {
            this.publisher = undefined;
            this.publisherReady = undefined;
          });
          return channel;
        })
        .catch((error: unknown) => {
          this.publisherReady = undefined;
          throw error;
        });
    }
    return this.publisherReady;
  }

  private async getConnection(): Promise<ChannelModel> {
    if (this.connection) {
      return this.connection;
    }
    if (!this.connecting) {
      this.connecting = amqp
        .connect(getRabbitMqUrl())
        .then((connection) => {
          this.connection = connection;
          connection.on('close', () => {
            this.connection = undefined;
            this.publisher = undefined;
            this.publisherReady = undefined;
          });
          connection.on('error', (error: Error) => {
            this.logger.warn(`RabbitMQ connection error: ${error.name}.`);
          });
          return connection;
        })
        .finally(() => {
          this.connecting = undefined;
        });
    }
    return this.connecting;
  }

  private async publishConfirmed(
    channel: ConfirmChannel,
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: amqp.Options.Publish,
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      channel.publish(exchange, routingKey, content, options, (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
}

function getRabbitMqUrl(): string {
  const host = process.env['RABBITMQ_HOST'];
  const username = process.env['RABBITMQ_USER'];
  const password = process.env['RABBITMQ_PASSWORD'];
  if (host && username && password) {
    const port = process.env['RABBITMQ_PORT'] ?? '5672';
    return `amqp://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${port}`;
  }
  const configuredUrl = process.env['RABBITMQ_URL'];
  if (configuredUrl) {
    return configuredUrl;
  }
  throw new Error('RabbitMQ connection settings are not configured.');
}

function parseEvent(content: Buffer): EventEnvelope {
  const parsed: unknown = JSON.parse(content.toString('utf8'));
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('id' in parsed) ||
    typeof parsed.id !== 'string' ||
    !('type' in parsed) ||
    typeof parsed.type !== 'string' ||
    !('version' in parsed) ||
    parsed.version !== 1 ||
    !('occurredAt' in parsed) ||
    typeof parsed.occurredAt !== 'string' ||
    !('aggregateType' in parsed) ||
    typeof parsed.aggregateType !== 'string' ||
    !('aggregateId' in parsed) ||
    typeof parsed.aggregateId !== 'string' ||
    !('payload' in parsed)
  ) {
    throw new Error('Unsupported or invalid event envelope.');
  }
  return parsed as EventEnvelope;
}

function retryCount(message: ConsumeMessage): number {
  const value = message.properties.headers?.['x-paylink-retry-count'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : 0;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
