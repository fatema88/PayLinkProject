import { jest } from '@jest/globals';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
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
    notification: {
      findMany: AsyncMock;
      findUnique: AsyncMock;
      updateMany: AsyncMock;
    };
  };
  let service: NotificationsService;

  beforeEach(() => {
    prisma = {
      notification: {
        findMany: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
        updateMany: jest.fn<AsyncMock>(),
      },
    };
    service = new NotificationsService(prisma as never);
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
    await expect(service.listFailedNotifications(customer)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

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
});
