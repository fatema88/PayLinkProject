import { jest } from '@jest/globals';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AccountStatus,
  AccountType,
  SupportTicketStatus,
  VerificationLevel,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { SupportService } from './support.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

describe('SupportService', () => {
  const customer: AuthenticatedAccount = {
    id: 21,
    name: 'Customer',
    email: 'customer@example.com',
    phone: '+201000000021',
    accountType: AccountType.Customer,
    verificationLevel: VerificationLevel.Basic,
    status: AccountStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: null,
  };
  const admin = { ...customer, id: 1, accountType: AccountType.Admin };
  const support = { ...customer, id: 2, accountType: AccountType.Support };
  const otherCustomer = { ...customer, id: 22 };

  let prisma: any;
  let service: SupportService;

  beforeEach(() => {
    prisma = {
      supportTicket: {
        create: jest.fn<AsyncMock>(),
        findMany: jest.fn<AsyncMock>(),
        findFirst: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
        update: jest.fn<AsyncMock>(),
      },
      supportMessage: {
        create: jest.fn<AsyncMock>(),
      },
      auditRecord: {
        create: jest.fn<AsyncMock>(),
      },
      $transaction: jest.fn(async (callback: (tx: any) => unknown) =>
        callback(prisma),
      ),
    };
    service = new SupportService(prisma);
  });

  it('creates a ticket and its first message for the signed-in customer', async () => {
    prisma.supportTicket.create.mockResolvedValue({ id: 4 });

    await expect(
      service.createTicket(customer, {
        subject: 'Payment issue',
        message: 'Please help.',
      }),
    ).resolves.toEqual({ id: 4 });
    expect(prisma.supportTicket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customerAccountId: customer.id,
          messages: {
            create: {
              senderAccountId: customer.id,
              message: 'Please help.',
            },
          },
        }),
      }),
    );
  });

  it('limits customer ticket queries to the signed-in account', async () => {
    prisma.supportTicket.findMany.mockResolvedValue([]);

    await service.listCustomerTickets(customer);

    expect(prisma.supportTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { customerAccountId: customer.id },
      }),
    );
  });

  it('does not reveal a different customer’s ticket', async () => {
    prisma.supportTicket.findFirst.mockResolvedValue(null);

    await expect(service.getCustomerTicket(customer, 4)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.supportTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 4, customerAccountId: customer.id },
      }),
    );
  });

  it('allows Support and admins, but not customers, to list all tickets', async () => {
    prisma.supportTicket.findMany.mockResolvedValue([]);
    await expect(service.listAdminTickets(admin)).resolves.toEqual([]);
    await expect(service.listAdminTickets(support)).resolves.toEqual([]);
    expect(() => service.listAdminTickets(customer)).toThrow(
      ForbiddenException,
    );
  });

  it('reopens a ticket when the customer replies', async () => {
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 4 });
    prisma.supportTicket.update.mockResolvedValue({ id: 4 });
    prisma.supportMessage.create.mockResolvedValue({ id: 8 });

    await expect(
      service.replyAsCustomer(customer, 4, { message: 'Additional details.' }),
    ).resolves.toEqual({ id: 8 });
    expect(prisma.supportTicket.update).toHaveBeenCalledWith({
      where: { id: 4 },
      data: { status: SupportTicketStatus.Open },
    });
  });

  it('marks admin replies as answered and rejects customer access to admin reply', async () => {
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 4 });
    prisma.supportTicket.update.mockResolvedValue({ id: 4 });
    prisma.supportMessage.create.mockResolvedValue({ id: 9 });

    await service.replyAsAdmin(admin, 4, {
      message: 'We are looking into it.',
    });
    expect(prisma.supportTicket.update).toHaveBeenCalledWith({
      where: { id: 4 },
      data: { status: SupportTicketStatus.Answered },
    });
    expect(prisma.auditRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorAccountId: admin.id,
          action: 'SUPPORT_TICKET_REPLIED',
          entityId: 4,
        }),
      }),
    );
    expect(() =>
      service.replyAsAdmin(otherCustomer, 4, { message: 'Not allowed.' }),
    ).toThrow(ForbiddenException);
  });

  it('audits a Support agent reply to a customer ticket', async () => {
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 4 });
    prisma.supportTicket.update.mockResolvedValue({ id: 4 });
    prisma.supportMessage.create.mockResolvedValue({ id: 10 });

    await service.replyAsAdmin(support, 4, {
      message: 'We are investigating this payment.',
    });

    expect(prisma.auditRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorAccountId: support.id,
          action: 'SUPPORT_TICKET_REPLIED',
          entityId: 4,
        }),
      }),
    );
  });
});
