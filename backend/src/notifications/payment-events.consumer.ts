import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PaymentStatus } from '../../generated/prisma/enums';
import { PAYMENT_STATUS_CHANGED_EVENT } from '../events/event-contracts';
import type { EventEnvelope } from '../events/event-contracts';
import { RabbitMqClient } from '../events/rabbitmq-client';
import { NotificationsService } from './notifications.service';

const QUEUE_NAME = 'paylink.notifications.payment-events.v1';

@Injectable()
export class PaymentEventsConsumer implements OnModuleInit {
  private readonly logger = new Logger(PaymentEventsConsumer.name);

  constructor(
    private readonly rabbitMq: RabbitMqClient,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    if (process.env['NOTIFICATIONS_WORKER_ENABLED'] === 'false') {
      return;
    }
    void this.rabbitMq.consume(
      QUEUE_NAME,
      PAYMENT_STATUS_CHANGED_EVENT,
      (event) => this.handle(event),
    );
  }

  private async handle(event: EventEnvelope): Promise<void> {
    if (event.type !== PAYMENT_STATUS_CHANGED_EVENT) {
      return;
    }
    const payload = event.payload;
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('paymentId' in payload) ||
      typeof payload.paymentId !== 'number' ||
      !Number.isInteger(payload.paymentId) ||
      !('newStatus' in payload) ||
      typeof payload.newStatus !== 'string'
    ) {
      throw new Error('Payment status event payload is invalid.');
    }
    if (!isPaymentStatus(payload.newStatus)) {
      throw new Error('Payment status event contains an unsupported status.');
    }
    await this.notifications.handlePaymentStatusEvent(
      event.id,
      payload.paymentId,
      payload.newStatus,
    );
    this.logger.debug(
      `Processed payment event ${event.id} for payment ${payload.paymentId}.`,
    );
  }
}

function isPaymentStatus(value: string): value is PaymentStatus {
  return Object.values(PaymentStatus).some((status) => status === value);
}
