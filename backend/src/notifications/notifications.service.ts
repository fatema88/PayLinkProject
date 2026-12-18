import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountType,
  NotificationChannel,
  NotificationDeliveryStatus,
  PaymentStatus,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  NOTIFICATION_SENDER,
  type NotificationSender,
} from './notification-sender';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5_000;
const PROCESSING_LEASE_MS = 60_000;
const POLL_INTERVAL_MS = 5_000;
const BATCH_SIZE = 50;

interface PaymentNotificationData {
  accountId: number;
  paymentId: number;
  status: PaymentStatus;
  sourceEventId?: string;
  billerName: string;
  billAmount: Prisma.Decimal;
  serviceFee: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  reference: string | null;
}

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private dispatchTimer: NodeJS.Timeout | undefined;
  private dispatching = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICATION_SENDER) private readonly sender: NotificationSender,
  ) {}

  onModuleInit(): void {
    if (process.env['NOTIFICATIONS_WORKER_ENABLED'] === 'false') {
      return;
    }
    this.dispatchTimer = setInterval(() => {
      void this.processPendingNotifications().catch((error: unknown) => {
        this.logger.error(
          `Notification dispatch sweep failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      });
    }, POLL_INTERVAL_MS);
    this.dispatchTimer.unref();
    void this.processPendingNotifications().catch((error: unknown) => {
      this.logger.error(
        `Initial notification dispatch failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    });
  }

  onModuleDestroy(): void {
    if (this.dispatchTimer) {
      clearInterval(this.dispatchTimer);
      this.dispatchTimer = undefined;
    }
  }

  listForAccount(actor: AuthenticatedAccount) {
    return this.prisma.notification.findMany({
      where: { accountId: actor.id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async markAsRead(actor: AuthenticatedAccount, notificationId: number) {
    const updated = await this.prisma.notification.updateMany({
      where: { id: notificationId, accountId: actor.id },
      data: { isRead: true },
    });
    if (updated.count !== 1) {
      throw new NotFoundException(`Notification ${notificationId} not found.`);
    }

    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) {
      throw new NotFoundException(`Notification ${notificationId} not found.`);
    }
    return notification;
  }

  async listFailedNotifications(actor: AuthenticatedAccount) {
    ensureAdmin(actor);
    return this.prisma.notification.findMany({
      where: { deliveryStatus: NotificationDeliveryStatus.Undelivered },
      orderBy: { createdAt: 'asc' },
    });
  }

  async retryFailedNotification(
    actor: AuthenticatedAccount,
    notificationId: number,
  ) {
    ensureAdmin(actor);
    const requeued = await this.prisma.notification.updateMany({
      where: {
        id: notificationId,
        deliveryStatus: NotificationDeliveryStatus.Undelivered,
      },
      data: {
        deliveryStatus: NotificationDeliveryStatus.Pending,
        retryCount: 0,
      },
    });
    if (requeued.count !== 1) {
      throw new NotFoundException(
        `Undelivered notification ${notificationId} not found.`,
      );
    }

    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notification) {
      throw new NotFoundException(
        `Undelivered notification ${notificationId} not found.`,
      );
    }
    return notification;
  }

  async enqueuePaymentNotifications(
    transaction: Prisma.TransactionClient,
    payment: PaymentNotificationData,
  ): Promise<void> {
    if (
      payment.status !== PaymentStatus.Completed &&
      payment.status !== PaymentStatus.Failed &&
      payment.status !== PaymentStatus.Refunded
    ) {
      return;
    }

    const reference = payment.reference ?? 'not available';
    const message =
      payment.status === PaymentStatus.Completed
        ? `Payment for ${payment.billerName} completed. Bill: ${payment.billAmount.toFixed(2)} EGP; fee: ${payment.serviceFee.toFixed(2)} EGP; total: ${payment.totalAmount.toFixed(2)} EGP; reference: ${reference}.`
        : `Payment for ${payment.billerName} failed because the biller did not complete it. ${payment.totalAmount.toFixed(2)} EGP held for this payment has been returned to your wallet. Reference: ${reference}.`;

    await transaction.notification.createMany({
      data: [NotificationChannel.SMS, NotificationChannel.Push].map(
        (channel) => ({
          accountId: payment.accountId,
          paymentId: payment.paymentId,
          channel,
          message,
          ...(payment.sourceEventId
            ? { sourceEventId: payment.sourceEventId }
            : {}),
          deliveryStatus: NotificationDeliveryStatus.Pending,
          nextAttemptAt: new Date(),
        }),
      ),
      skipDuplicates: true,
    });
  }

  async handlePaymentStatusEvent(
    eventId: string,
    paymentId: number,
    status: PaymentStatus,
  ): Promise<void> {
    if (
      status !== PaymentStatus.Completed &&
      status !== PaymentStatus.Refunded
    ) {
      return;
    }
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        status: true,
        billAmount: true,
        serviceFee: true,
        totalAmount: true,
        billerReference: true,
        wallet: { select: { accountId: true } },
        service: { select: { biller: { select: { name: true } } } },
      },
    });
    if (!payment) {
      throw new NotFoundException(
        `Payment ${paymentId} from event ${eventId} was not found.`,
      );
    }
    if (payment.status !== status) {
      return;
    }
    await this.prisma.$transaction((transaction) =>
      this.enqueuePaymentNotifications(transaction, {
        accountId: payment.wallet.accountId,
        paymentId: payment.id,
        status,
        sourceEventId: eventId,
        billerName: payment.service.biller.name,
        billAmount: payment.billAmount,
        serviceFee: payment.serviceFee,
        totalAmount: payment.totalAmount,
        reference: payment.billerReference,
      }),
    );
  }

  async processPendingNotifications(): Promise<void> {
    if (this.dispatching) {
      return;
    }
    this.dispatching = true;
    try {
      const now = new Date();
      const pending = await this.prisma.notification.findMany({
        where: {
          OR: [
            {
              deliveryStatus: NotificationDeliveryStatus.Pending,
              OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
            },
            {
              deliveryStatus: NotificationDeliveryStatus.Processing,
              leaseExpiresAt: { lte: now },
            },
          ],
        },
        orderBy: { createdAt: 'asc' },
        take: BATCH_SIZE,
        select: { id: true },
      });

      for (const notification of pending) {
        await this.dispatchNotification(notification.id, now);
      }
    } finally {
      this.dispatching = false;
    }
  }

  private async dispatchNotification(
    notificationId: number,
    now: Date,
  ): Promise<void> {
    const leaseToken = randomUUID();
    const claimed = await this.prisma.notification.updateMany({
      where: {
        id: notificationId,
        OR: [
          {
            deliveryStatus: NotificationDeliveryStatus.Pending,
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
          },
          {
            deliveryStatus: NotificationDeliveryStatus.Processing,
            leaseExpiresAt: { lte: now },
          },
        ],
      },
      data: {
        deliveryStatus: NotificationDeliveryStatus.Processing,
        leaseToken,
        leaseExpiresAt: new Date(now.getTime() + PROCESSING_LEASE_MS),
      },
    });
    if (claimed.count !== 1) {
      return;
    }

    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      include: { account: { select: { phone: true } } },
    });
    if (!notification) {
      throw new NotFoundException(`Notification ${notificationId} not found.`);
    }

    try {
      await this.sender.send({
        id: notification.id,
        accountId: notification.accountId,
        phone: notification.account.phone,
        channel: notification.channel,
        message: notification.message,
      });
      await this.prisma.notification.updateMany({
        where: {
          id: notificationId,
          deliveryStatus: NotificationDeliveryStatus.Processing,
          leaseToken,
        },
        data: {
          deliveryStatus: NotificationDeliveryStatus.Sent,
          leaseToken: null,
          leaseExpiresAt: null,
          nextAttemptAt: null,
        },
      });
    } catch (error) {
      const exhausted = notification.retryCount >= MAX_RETRIES;
      const retryCount = exhausted ? MAX_RETRIES : notification.retryCount + 1;
      await this.prisma.notification.updateMany({
        where: {
          id: notificationId,
          deliveryStatus: NotificationDeliveryStatus.Processing,
          leaseToken,
        },
        data: {
          deliveryStatus: exhausted
            ? NotificationDeliveryStatus.Undelivered
            : NotificationDeliveryStatus.Pending,
          retryCount,
          nextAttemptAt: exhausted
            ? null
            : new Date(Date.now() + RETRY_DELAY_MS),
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      const retryOutcome = exhausted
        ? `retry limit ${MAX_RETRIES} exhausted`
        : `scheduling retry ${retryCount}/${MAX_RETRIES}`;
      this.logger.warn(
        `Notification ${notificationId} delivery failed (${error instanceof Error ? error.name : 'unknown error'}); ${retryOutcome}.`,
      );
    }
  }
}

function ensureAdmin(actor: AuthenticatedAccount): void {
  if (actor.accountType !== AccountType.Admin) {
    throw new ForbiddenException('Only admins can manage notifications.');
  }
}
