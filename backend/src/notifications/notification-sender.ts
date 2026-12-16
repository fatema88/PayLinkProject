import { Injectable, Logger } from '@nestjs/common';
import type { NotificationChannel } from '../../generated/prisma/enums';

export const NOTIFICATION_SENDER = Symbol('NOTIFICATION_SENDER');

export interface NotificationMessage {
  id: number;
  accountId: number;
  phone: string;
  channel: NotificationChannel;
  message: string;
}

export interface NotificationSender {
  send(notification: NotificationMessage): Promise<void>;
}

@Injectable()
export class SimulatedNotificationSender implements NotificationSender {
  private readonly logger = new Logger(SimulatedNotificationSender.name);

  async send(notification: NotificationMessage): Promise<void> {
    this.logger.log(
      `Simulated ${notification.channel} delivery accepted for notification ${notification.id}.`,
    );
  }
}
