import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { EventEnvelope } from './event-contracts';
import { RabbitMqClient } from './rabbitmq-client';

const OUTBOX_BATCH_SIZE = 25;
const OUTBOX_LEASE_MS = 30_000;
const OUTBOX_POLL_INTERVAL_MS = 1_000;

export interface NewOutboxEvent {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  deduplicationKey: string;
  payload: Prisma.InputJsonValue;
  occurredAt?: Date;
}

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private timer: NodeJS.Timeout | undefined;
  private publishing = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitMq: RabbitMqClient,
  ) {}

  async record(
    transaction: Prisma.TransactionClient,
    event: NewOutboxEvent,
  ): Promise<string> {
    const id = randomUUID();
    await transaction.outboxEvent.create({
      data: {
        id,
        eventType: event.eventType,
        schemaVersion: 1,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        deduplicationKey: event.deduplicationKey,
        payload: event.payload,
        occurredAt: event.occurredAt ?? new Date(),
      },
    });
    return id;
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.publishPending().catch((error: unknown) => {
        this.logger.error(`Outbox sweep failed: ${errorName(error)}.`);
      });
    }, OUTBOX_POLL_INTERVAL_MS);
    this.timer.unref();
    void this.publishPending().catch((error: unknown) => {
      this.logger.error(`Initial outbox sweep failed: ${errorName(error)}.`);
    });
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async publishPending(): Promise<void> {
    if (this.publishing || this.stopped) {
      return;
    }
    this.publishing = true;
    try {
      const now = new Date();
      const pending = await this.prisma.outboxEvent.findMany({
        where: {
          publishedAt: null,
          nextAttemptAt: { lte: now },
          OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
        },
        orderBy: { createdAt: 'asc' },
        take: OUTBOX_BATCH_SIZE,
        select: { id: true },
      });

      for (const candidate of pending) {
        await this.publishOne(candidate.id, now);
      }
    } finally {
      this.publishing = false;
    }
  }

  private async publishOne(id: string, now: Date): Promise<void> {
    const leaseToken = randomUUID();
    const claimed = await this.prisma.outboxEvent.updateMany({
      where: {
        id,
        publishedAt: null,
        nextAttemptAt: { lte: now },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
      },
      data: {
        leaseToken,
        leaseExpiresAt: new Date(now.getTime() + OUTBOX_LEASE_MS),
      },
    });
    if (claimed.count !== 1) {
      return;
    }

    const event = await this.prisma.outboxEvent.findUnique({
      where: { id },
    });
    if (!event) {
      throw new Error(`Claimed outbox event ${id} is missing.`);
    }
    if (event.schemaVersion !== 1) {
      throw new Error(`Outbox event ${id} has an unsupported schema version.`);
    }

    const envelope: EventEnvelope = {
      id: event.id,
      type: event.eventType,
      version: 1,
      occurredAt: event.occurredAt.toISOString(),
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload,
    };

    try {
      await this.rabbitMq.publish(envelope);
      await this.prisma.outboxEvent.updateMany({
        where: { id, leaseToken },
        data: {
          publishedAt: new Date(),
          leaseToken: null,
          leaseExpiresAt: null,
          lastError: null,
        },
      });
    } catch (error) {
      const retryDelay = Math.min(
        60_000,
        1_000 * 2 ** Math.min(event.publishAttempts, 6),
      );
      await this.prisma.outboxEvent.updateMany({
        where: { id, leaseToken },
        data: {
          publishAttempts: { increment: 1 },
          nextAttemptAt: new Date(Date.now() + retryDelay),
          leaseToken: null,
          leaseExpiresAt: null,
          lastError: errorName(error).slice(0, 100),
        },
      });
      this.logger.warn(
        `Outbox event ${event.id} publish deferred; error=${errorName(error)}.`,
      );
    }
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}
