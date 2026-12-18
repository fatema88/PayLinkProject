import { jest } from '@jest/globals';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AccountStatus,
  AccountType,
  NotificationChannel,
  NotificationDeliveryStatus,
  PaymentStatus,
  VerificationLevel,
} from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';
import type { AuthenticatedAccount } from '../auth/auth.types';
import type { NotificationMessage } from './notification-sender';
import { NotificationsService } from './notifications.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

describe('NotificationsService', () => {
  const customer: AuthenticatedAccount = {
    id: 17,
    name: 'Customer',
    email: 'customer@example.com',
    phone: '+201012345678',
    accountType: AccountType.Customer,
    verificationLevel: VerificationLevel.Basic,
    status: AccountStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: { id: 9, currency: 'EGP' },
  };
  const admin = { ...customer, id: 1, accountType: AccountType.Admin };

  let prisma: {
    payment: { findUnique: AsyncMock };
    notification: {
      findMany: AsyncMock;
      findUnique: AsyncMock;
      updateMany: AsyncMock;
    };
    $transaction: (callback: (transaction: unknown) => unknown) => unknown;
  };
  let send: jest.Mock<(notification: NotificationMessage) => Promise<void>>;
  let service: NotificationsService;

  beforeEach(() => {
    prisma = {
      payment: {
        findUnique: jest.fn<AsyncMock>(),
      },
      notification: {
        findMany: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
        updateMany: jest.fn<AsyncMock>(),
      },
      $transaction: jest.fn(async (callback: (transaction: unknown) => unknown) =>
        callback({ notification: { createMany: jest.fn<AsyncMock>() } }),
      ),
    };
    send = jest.fn<(notification: NotificationMessage) => Promise<void>>();
    service = new NotificationsService(prisma as never, { send });
  });

  it('lists only the authenticated account notifications, newest first', async () => {
    const notifications = [{ id: 3 }, { id: 2 }];
    prisma.notification.findMany.mockResolvedValue(notifications);

    await expect(service.listForAccount(customer)).resolves.toEqual(
      notifications,
    );
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where: { accountId: customer.id },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('marks a notification read only when it belongs to the account', async () => {
    prisma.notification.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.findUnique.mockResolvedValue({ id: 41, isRead: true });

    await expect(service.markAsRead(customer, 41)).resolves.toEqual({
      id: 41,
      isRead: true,
    });
    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: { id: 41, accountId: customer.id },
      data: { isRead: true },
    });

    prisma.notification.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.markAsRead(customer, 42)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('restricts failed-notification operations to admins', async () => {
    await expect(
      service.listFailedNotifications(customer),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.notification.findMany.mockResolvedValue([{ id: 7 }]);
    await expect(service.listFailedNotifications(admin)).resolves.toEqual([
      { id: 7 },
    ]);
    expect(prisma.notification.findMany).toHaveBeenCalledWith({
      where: { deliveryStatus: 'Undelivered' },
      orderBy: { createdAt: 'asc' },
    });
  });

  it('requeues an undelivered notification for an admin retry', async () => {
    prisma.notification.updateMany.mockResolvedValue({ count: 1 });
    prisma.notification.findUnique.mockResolvedValue({
      id: 7,
      deliveryStatus: 'Pending',
      retryCount: 0,
    });

    await expect(service.retryFailedNotification(admin, 7)).resolves.toEqual({
      id: 7,
      deliveryStatus: 'Pending',
      retryCount: 0,
    });
    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: { id: 7, deliveryStatus: 'Undelivered' },
      data: { deliveryStatus: 'Pending', retryCount: 0 },
    });
  });

  it('creates SMS and push messages for terminal payment outcomes', async () => {
    const createMany = jest.fn(async () => ({ count: 2 }));
    const transaction = { notification: { createMany } };

    await service.enqueuePaymentNotifications(transaction as never, {
      accountId: customer.id,
      paymentId: 51,
      status: PaymentStatus.Completed,
      billerName: 'ElectroCo',
      billAmount: new Prisma.Decimal('350.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      totalAmount: new Prisma.Decimal('352.50'),
      reference: 'REF-51',
    });

    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          accountId: customer.id,
          paymentId: 51,
          channel: NotificationChannel.SMS,
          message:
            'Payment for ElectroCo completed. Bill: 350.00 EGP; fee: 2.50 EGP; total: 352.50 EGP; reference: REF-51.',
          deliveryStatus: NotificationDeliveryStatus.Pending,
          nextAttemptAt: expect.any(Date),
        },
        {
          accountId: customer.id,
          paymentId: 51,
          channel: NotificationChannel.Push,
          message:
            'Payment for ElectroCo completed. Bill: 350.00 EGP; fee: 2.50 EGP; total: 352.50 EGP; reference: REF-51.',
          deliveryStatus: NotificationDeliveryStatus.Pending,
          nextAttemptAt: expect.any(Date),
        },
      ],
      skipDuplicates: true,
    });
  });

  it('explains that failed payments returned the held amount', async () => {
    const createMany = jest.fn(async () => ({ count: 2 }));

    await service.enqueuePaymentNotifications(
      { notification: { createMany } } as never,
      {
        accountId: customer.id,
        paymentId: 52,
        status: PaymentStatus.Failed,
        billerName: 'AquaCo',
        billAmount: new Prisma.Decimal('120.00'),
        serviceFee: new Prisma.Decimal('3.00'),
        totalAmount: new Prisma.Decimal('123.00'),
        reference: 'REF-52',
      },
    );

    expect(createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          message:
            'Payment for AquaCo failed because the biller did not complete it. 123.00 EGP held for this payment has been returned to your wallet. Reference: REF-52.',
        }),
      ]),
      skipDuplicates: true,
    });

  });

  it('sends the failure notice after the automatic refund transition', async () => {
    const createMany = jest.fn(async () => ({ count: 2 }));

    await service.enqueuePaymentNotifications(
      { notification: { createMany } } as never,
      {
        accountId: customer.id,
        paymentId: 53,
        status: PaymentStatus.Refunded,
        billerName: 'AquaCo',
        billAmount: new Prisma.Decimal('120.00'),
        serviceFee: new Prisma.Decimal('3.00'),
        totalAmount: new Prisma.Decimal('123.00'),
        reference: 'REF-53',
      },
    );

    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            channel: NotificationChannel.SMS,
            message: expect.stringContaining('returned to your wallet'),
          }),
          expect.objectContaining({
            channel: NotificationChannel.Push,
            message: expect.stringContaining('returned to your wallet'),
          }),
        ]),
      }),
    );
  });

  it('does not enqueue notifications before a terminal payment outcome', async () => {
    const createMany = jest.fn(async () => ({ count: 0 }));

    await service.enqueuePaymentNotifications(
      { notification: { createMany } } as never,
      {
        accountId: customer.id,
        paymentId: 53,
        status: PaymentStatus.SentToBiller,
        billerName: 'ElectroCo',
        billAmount: new Prisma.Decimal('50.00'),
        serviceFee: new Prisma.Decimal('1.00'),
        totalAmount: new Prisma.Decimal('51.00'),
        reference: 'REF-53',
      },
    );

    expect(createMany).not.toHaveBeenCalled();
  });

  it('creates payment notifications idempotently from a completed event', async () => {
    const createMany = jest.fn<AsyncMock>().mockResolvedValue({ count: 2 });
    prisma.payment.findUnique.mockResolvedValue({
      id: 53,
      status: PaymentStatus.Completed,
      billAmount: new Prisma.Decimal('50.00'),
      serviceFee: new Prisma.Decimal('1.00'),
      totalAmount: new Prisma.Decimal('51.00'),
      billerReference: 'REF-53',
      wallet: { accountId: customer.id },
      service: { biller: { name: 'ElectroCo' } },
    });
    prisma.$transaction = jest.fn(
      async (callback: (transaction: unknown) => unknown) =>
        callback({ notification: { createMany } }),
    );

    await service.handlePaymentStatusEvent(
      'b0a17721-a7b5-48f4-a3ef-20e721de7af9',
      53,
      PaymentStatus.Completed,
    );

    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.arrayContaining([
          expect.objectContaining({
            sourceEventId: 'b0a17721-a7b5-48f4-a3ef-20e721de7af9',
            channel: NotificationChannel.SMS,
          }),
          expect.objectContaining({
            sourceEventId: 'b0a17721-a7b5-48f4-a3ef-20e721de7af9',
            channel: NotificationChannel.Push,
          }),
        ]),
        skipDuplicates: true,
      }),
    );
  });

  it('retries failed delivery three times before marking it undelivered', async () => {
    const notification = {
      id: 8,
      accountId: customer.id,
      channel: NotificationChannel.SMS,
      message: 'Payment failed.',
      deliveryStatus: NotificationDeliveryStatus.Pending,
      retryCount: 0,
      leaseToken: null as string | null,
      account: { phone: customer.phone },
    };
    prisma.notification.findMany.mockResolvedValue([{ id: notification.id }]);
    prisma.notification.findUnique.mockImplementation(async () => notification);
    prisma.notification.updateMany.mockImplementation(
      async (input: unknown) => {
        const { where, data } = input as {
          where: { deliveryStatus: string; leaseToken?: string };
          data: {
            deliveryStatus: string;
            retryCount?: number;
            leaseToken?: string | null;
          };
        };
        if (
          notification.deliveryStatus === NotificationDeliveryStatus.Pending &&
          data.deliveryStatus === NotificationDeliveryStatus.Processing
        ) {
          notification.deliveryStatus = data.deliveryStatus;
          notification.leaseToken = data.leaseToken ?? null;
          return { count: 1 };
        }
        if (
          notification.deliveryStatus !==
            NotificationDeliveryStatus.Processing ||
          notification.leaseToken !== where.leaseToken
        ) {
          return { count: 0 };
        }
        notification.deliveryStatus = data.deliveryStatus;
        notification.retryCount = data.retryCount ?? notification.retryCount;
        notification.leaseToken = data.leaseToken ?? null;
        return { count: 1 };
      },
    );
    send.mockRejectedValue(new Error('provider unavailable'));

    for (let attempt = 0; attempt < 4; attempt++) {
      await service.processPendingNotifications();
    }

    expect(send).toHaveBeenCalledTimes(4);
    expect(notification.deliveryStatus).toBe(
      NotificationDeliveryStatus.Undelivered,
    );
    expect(notification.retryCount).toBe(3);
  });

  it('stops retrying after the sender accepts a notification', async () => {
    const notification = {
      id: 9,
      accountId: customer.id,
      channel: NotificationChannel.Push,
      message: 'Payment completed.',
      deliveryStatus: NotificationDeliveryStatus.Pending,
      retryCount: 0,
      leaseToken: null as string | null,
      account: { phone: customer.phone },
    };
    prisma.notification.findMany.mockResolvedValue([{ id: notification.id }]);
    prisma.notification.findUnique.mockImplementation(async () => notification);
    prisma.notification.updateMany.mockImplementation(
      async (input: unknown) => {
        const { where, data } = input as {
          where: { deliveryStatus: string; leaseToken?: string };
          data: { deliveryStatus: string; leaseToken?: string | null };
        };
        if (
          notification.deliveryStatus === NotificationDeliveryStatus.Pending &&
          data.deliveryStatus === NotificationDeliveryStatus.Processing
        ) {
          notification.deliveryStatus = data.deliveryStatus;
          notification.leaseToken = data.leaseToken ?? null;
          return { count: 1 };
        }
        if (notification.leaseToken !== where.leaseToken) {
          return { count: 0 };
        }
        notification.deliveryStatus = data.deliveryStatus;
        notification.leaseToken = data.leaseToken ?? null;
        return { count: 1 };
      },
    );
    send.mockResolvedValue();

    await service.processPendingNotifications();

    expect(send).toHaveBeenCalledTimes(1);
    expect(notification.deliveryStatus).toBe(NotificationDeliveryStatus.Sent);
  });
});
