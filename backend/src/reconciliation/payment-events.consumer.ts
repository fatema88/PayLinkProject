import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  PAYMENT_STATUS_CHANGED_EVENT,
  RECONCILIATION_REPORT_CREATED_EVENT,
} from '../events/event-contracts';
import type { EventEnvelope } from '../events/event-contracts';
import { RabbitMqClient } from '../events/rabbitmq-client';
import { PrismaService } from '../prisma/prisma.service';

const QUEUE_NAME = 'paylink.reconciliation.events.v1';

@Injectable()
export class ReconciliationEventsConsumer implements OnModuleInit {
  private readonly logger = new Logger(ReconciliationEventsConsumer.name);

  constructor(
    private readonly rabbitMq: RabbitMqClient,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    if (process.env['RECONCILIATION_WORKER_ENABLED'] === 'false') {
      return;
    }
    void this.rabbitMq.consume(QUEUE_NAME, 'paylink.#.v1', (event) =>
      this.handle(event),
    );
  }

  async handle(event: EventEnvelope): Promise<void> {
    if (
      event.type !== PAYMENT_STATUS_CHANGED_EVENT &&
      event.type !== RECONCILIATION_REPORT_CREATED_EVENT
    ) {
      this.logger.warn(`Ignoring unsupported event type ${event.type}.`);
      return;
    }
    if (!event.payload || typeof event.payload !== 'object') {
      throw new Error('Reconciliation event payload must be an object.');
    }
    await this.prisma.reconciliationEvent.createMany({
      data: [
        {
          eventId: event.id,
          eventType: event.type,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          payload: event.payload as Prisma.InputJsonObject,
          occurredAt: new Date(event.occurredAt),
        },
      ],
      skipDuplicates: true,
    });
    this.logger.debug(`Recorded reconciliation event ${event.id}.`);
  }
}
