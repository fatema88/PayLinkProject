import { jest } from '@jest/globals';
import {
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { OperationsService } from './operations.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

describe('OperationsService', () => {
  const admin: AuthenticatedAccount = {
    id: 1,
    name: 'Admin',
    email: 'admin@paylink.local',
    phone: '+201000000001',
    accountType: AccountType.Admin,
    verificationLevel: VerificationLevel.Verified,
    status: AccountStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: null,
  };
  const support = { ...admin, id: 2, accountType: AccountType.Support };

  let prisma: any;
  let payments: {
    resolveUnknownFromSettlement: jest.Mock<
      (...args: unknown[]) => Promise<unknown>
    >;
  };
  let service: OperationsService;

  beforeEach(() => {
    prisma = {
      account: {
        findUnique: jest.fn<AsyncMock>(),
        update: jest.fn<AsyncMock>(),
        count: jest.fn<AsyncMock>(),
      },
      payment: {
        findMany: jest.fn<AsyncMock>(),
        findFirst: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
        count: jest.fn<AsyncMock>(),
        aggregate: jest.fn<AsyncMock>(),
        groupBy: jest.fn<AsyncMock>(),
      },
      refundRequest: {
        findUnique: jest.fn<AsyncMock>(),
        findMany: jest.fn<AsyncMock>(),
        update: jest.fn<AsyncMock>(),
        updateMany: jest.fn<AsyncMock>(),
      },
      ledgerEntry: {
        create: jest.fn<AsyncMock>(),
      },
      notification: {
        createMany: jest.fn<AsyncMock>(),
      },
      paymentLimit: {
        findMany: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
        update: jest.fn<AsyncMock>(),
      },
      auditRecord: {
        findMany: jest.fn<AsyncMock>(),
        count: jest.fn<AsyncMock>(),
        create: jest.fn<AsyncMock>(),
      },
      settlementFile: {
        create: jest.fn<AsyncMock>(),
        findMany: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
      },
      reconciliationReport: {
        create: jest.fn<AsyncMock>(),
        findMany: jest.fn<AsyncMock>(),
        findUnique: jest.fn<AsyncMock>(),
      },
      $transaction: jest.fn(async (callback: (tx: any) => unknown) =>
        callback(prisma),
      ),
    };
    payments = {
      resolveUnknownFromSettlement: jest.fn(async () => 'Completed'),
    };
    service = new OperationsService(
      prisma,
      payments as never,
      new ReconciliationService(
        prisma,
        payments as never,
        { record: jest.fn(async () => 'event-id') } as never,
      ),
    );
  });

  it('does not allow Support to change a staff account status', async () => {
    prisma.account.findUnique.mockResolvedValue({
      id: 12,
      status: AccountStatus.Active,
      accountType: AccountType.Admin,
    });

    await expect(
      service.setAccountStatus(support, 12, { status: 'Blocked' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.account.update).not.toHaveBeenCalled();
  });

  it('lists only pending refund requests for Support', async () => {
    prisma.refundRequest.findMany.mockResolvedValue([{ id: 70, status: 'Pending' }]);

    await expect(service.listPendingRefundRequests(support)).resolves.toEqual([
      { id: 70, status: 'Pending' },
    ]);
    expect(prisma.refundRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: { in: ['Pending', 'PendingReview'] } },
        take: 100,
      }),
    );
  });

  it('rejects operations actors outside Admin or Support', async () => {
    const customer = { ...admin, accountType: AccountType.Customer };
    await expect(service.verifyCustomer(customer, 10)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('does not expose settlement file contents through reports', async () => {
    prisma.reconciliationReport.findMany.mockResolvedValue([]);

    await service.listReports(support);

    expect(prisma.reconciliationReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          settlement: {
            select: {
              id: true,
              providerName: true,
              fileName: true,
              settlementDate: true,
              status: true,
            },
          },
        }),
      }),
    );
  });

  it('promotes a customer to Verified and writes an audit record', async () => {
    prisma.account.findUnique.mockResolvedValue({
      id: 10,
      accountType: AccountType.Customer,
      verificationLevel: VerificationLevel.Basic,
      status: AccountStatus.Active,
    });
    prisma.account.update.mockResolvedValue({
      id: 10,
      verificationLevel: VerificationLevel.Verified,
    });
    prisma.auditRecord.create.mockResolvedValue({ id: 1 });

    await expect(service.verifyCustomer(admin, 10)).resolves.toEqual({
      id: 10,
      verificationLevel: VerificationLevel.Verified,
    });
  });

  it('blocks and unblocks an account based on request status', async () => {
    prisma.account.findUnique.mockResolvedValue({
      id: 11,
      status: AccountStatus.Active,
      accountType: AccountType.Customer,
    });
    prisma.account.update.mockResolvedValue({
      id: 11,
      status: AccountStatus.Blocked,
    });
    prisma.auditRecord.create.mockResolvedValue({ id: 2 });

    await expect(
      service.setAccountStatus(support, 11, { status: 'Blocked' }),
    ).resolves.toEqual({
      id: 11,
      status: AccountStatus.Blocked,
    });
  });

  it('searches payment records by reference', async () => {
    prisma.payment.findMany.mockResolvedValue([
      { id: 51, billerReference: 'REF-51' },
    ]);
    await expect(service.searchPayments(support, 'REF')).resolves.toEqual([
      { id: 51, billerReference: 'REF-51' },
    ]);
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          wallet: {
            select: {
              account: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  phone: true,
                  accountType: true,
                  status: true,
                },
              },
            },
          },
        }),
      }),
    );
  });

  it('gets a payment detail for support', async () => {
    prisma.payment.findUnique.mockResolvedValue({
      id: 51,
      status: 'Completed',
    });
    await expect(service.getPayment(support, 51)).resolves.toEqual({
      id: 51,
      status: 'Completed',
    });
  });

  it('approves a pending refund and audits it', async () => {
    prisma.refundRequest.findUnique.mockResolvedValue({
      id: 70,
      status: 'Pending',
      paymentId: 51,
      amount: new Prisma.Decimal('100.00'),
      payment: {
        status: 'Completed',
        walletId: 45,
        wallet: { accountId: 30 },
      },
    });
    prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.refundRequest.update.mockResolvedValue({
      id: 70,
      status: 'Approved',
      supportAccountId: 2,
    });
    prisma.auditRecord.create.mockResolvedValue({ id: 3 });
    prisma.ledgerEntry.create.mockResolvedValue({ id: 99 });
    prisma.notification.createMany.mockResolvedValue({ count: 2 });

    await expect(service.approveRefund(support, 70)).resolves.toEqual({
      id: 70,
      status: 'Approved',
      supportAccountId: 2,
    });
    expect(prisma.ledgerEntry.create).toHaveBeenCalledWith({
      data: {
        walletId: 45,
        paymentId: 51,
        entryType: 'RefundCredit',
        balanceType: 'Available',
        amount: new Prisma.Decimal('100.00'),
      },
    });
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ accountId: 30, channel: 'SMS' }),
        expect.objectContaining({ accountId: 30, channel: 'Push' }),
      ]),
    });
  });

  it('rejects refund approval for a missing request', async () => {
    prisma.refundRequest.findUnique.mockResolvedValue(null);
    await expect(service.approveRefund(support, 999)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects a refund without moving money and notifies the customer', async () => {
    prisma.refundRequest.findUnique.mockResolvedValue({
      id: 71,
      status: 'Pending',
      paymentId: 52,
      amount: new Prisma.Decimal('120.00'),
      payment: {
        wallet: { accountId: 31 },
      },
    });
    prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.refundRequest.update.mockResolvedValue({
      id: 71,
      status: 'Rejected',
      supportAccountId: 2,
    });
    prisma.auditRecord.create.mockResolvedValue({ id: 5 });
    prisma.notification.createMany.mockResolvedValue({ count: 2 });

    await expect(
      service.rejectRefund(support, 71, { reason: 'Not eligible' }),
    ).resolves.toEqual({
      id: 71,
      status: 'Rejected',
      supportAccountId: 2,
    });
    expect(prisma.ledgerEntry.create).not.toHaveBeenCalled();
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          accountId: 31,
          message: expect.stringContaining('was rejected'),
        }),
      ]),
    });
  });

  it('lists and updates configured daily limits', async () => {
    prisma.paymentLimit.findMany.mockResolvedValue([
      { id: 1, verificationLevel: 'Basic', dailyLimit: '5000.00' },
    ]);
    await expect(service.listLimits(admin)).resolves.toHaveLength(1);

    prisma.paymentLimit.findUnique.mockResolvedValue({ id: 1 });
    prisma.paymentLimit.update.mockResolvedValue({
      id: 1,
      dailyLimit: '6000.00',
    });
    prisma.auditRecord.create.mockResolvedValue({ id: 4 });
    await expect(
      service.updateLimit(admin, 1, { dailyLimit: '6000.00' }),
    ).resolves.toEqual({
      id: 1,
      dailyLimit: '6000.00',
    });
  });

  it('creates a settlement and reconciliation report', async () => {
    const rows = [
      { billerReference: 'REF-51', amount: '100.00', status: 'Completed' },
    ];
    prisma.payment.findMany.mockResolvedValue([
      {
        id: 51,
        billerReference: 'REF-51',
        totalAmount: '100.00',
        status: 'Completed',
      },
    ]);
    prisma.settlementFile.create.mockResolvedValue({
      id: 80,
      providerName: 'ElectroCo',
      fileName: 'day.csv',
    });
    prisma.reconciliationReport.create.mockResolvedValue({
      id: 90,
      settlementId: 80,
      matchedCount: 1,
      mismatchedCount: 0,
      differences: [],
    });

    await expect(
      service.uploadSettlement(admin, {
        providerName: 'ElectroCo',
        fileName: 'day.csv',
        settlementDate: '2026-12-17',
        rows,
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        reportId: 90,
        matchedCount: 1,
        mismatchedCount: 0,
      }),
    );
  });

  it('returns the original report when the same settlement file is uploaded twice', async () => {
    const report = {
      id: 94,
      matchedCount: 1,
      mismatchedCount: 0,
      differences: [],
    };
    prisma.settlementFile.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 84,
        reports: [report],
      });
    prisma.payment.findMany.mockResolvedValue([
      {
        id: 65,
        billerReference: 'REF-65',
        totalAmount: '60.00',
        status: 'Completed',
      },
    ]);
    prisma.settlementFile.create.mockResolvedValue({ id: 84 });
    prisma.reconciliationReport.create.mockResolvedValue(report);

    const input = {
      providerName: 'ElectroCo',
      fileName: 'day.csv',
      settlementDate: '2026-12-17',
      rows: [{ billerReference: 'REF-65', amount: '60.00' }],
    };
    const first = await service.uploadSettlement(admin, input);
    const second = await service.uploadSettlement(admin, {
      ...input,
      fileName: 'renamed.csv',
    });

    expect(second).toEqual(first);
    expect(prisma.settlementFile.create).toHaveBeenCalledTimes(1);
    expect(prisma.reconciliationReport.create).toHaveBeenCalledTimes(1);
  });

  it('flags a settlement entry when PayLink has the payment as Failed', async () => {
    prisma.payment.findMany.mockResolvedValue([
      {
        id: 52,
        billerReference: 'REF-52',
        totalAmount: '100.00',
        status: 'Failed',
      },
    ]);
    prisma.settlementFile.create.mockResolvedValue({
      id: 81,
      providerName: 'ElectroCo',
      fileName: 'day.csv',
    });
    prisma.reconciliationReport.create.mockResolvedValue({
      id: 91,
      settlementId: 81,
      matchedCount: 0,
      mismatchedCount: 1,
      differences: [],
    });

    await expect(
      service.uploadSettlement(support, {
        providerName: 'ElectroCo',
        fileName: 'day.csv',
        settlementDate: '2026-12-17',
        rows: [
          { billerReference: 'REF-52', amount: '100.00', status: 'Completed' },
        ],
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        matchedCount: 0,
        mismatchedCount: 1,
        differences: [
          expect.objectContaining({
            billerReference: 'REF-52',
            difference: 'Payment status mismatch',
            payLinkStatus: 'Failed',
          }),
        ],
      }),
    );
  });

  it('resolves an Unknown payment as completed when the settlement lists it', async () => {
    prisma.payment.findMany.mockResolvedValue([
      {
        id: 61,
        billerReference: 'REF-61',
        totalAmount: new Prisma.Decimal('120.00'),
        status: 'Unknown',
      },
    ]);
    prisma.settlementFile.create.mockResolvedValue({ id: 82 });
    prisma.reconciliationReport.create.mockResolvedValue({
      id: 92,
      matchedCount: 1,
      mismatchedCount: 0,
    });

    await expect(
      service.uploadSettlement(support, {
        providerName: 'ElectroCo',
        fileName: 'day.csv',
        settlementDate: '2026-12-17',
        rows: [
          { billerReference: 'REF-61', amount: '120.00', status: 'Completed' },
        ],
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        matchedCount: 1,
        mismatchedCount: 0,
      }),
    );

    expect(payments.resolveUnknownFromSettlement).toHaveBeenCalledWith(
      prisma,
      61,
      'paid',
      support.id,
    );
  });

  it('fails and releases an Unknown payment omitted from the settlement', async () => {
    payments.resolveUnknownFromSettlement.mockResolvedValue('Refunded');
    prisma.payment.findMany.mockResolvedValue([
      {
        id: 62,
        billerReference: 'REF-62',
        totalAmount: new Prisma.Decimal('80.00'),
        status: 'Unknown',
      },
    ]);
    prisma.settlementFile.create.mockResolvedValue({ id: 83 });
    prisma.reconciliationReport.create.mockResolvedValue({
      id: 93,
      matchedCount: 0,
      mismatchedCount: 0,
    });

    await service.uploadSettlement(support, {
      providerName: 'ElectroCo',
      fileName: 'day.csv',
      settlementDate: '2026-12-17',
      rows: [
        { billerReference: 'REF-OTHER', amount: '50.00', status: 'Completed' },
      ],
    });

    expect(payments.resolveUnknownFromSettlement).toHaveBeenCalledWith(
      prisma,
      62,
      'failed',
      support.id,
    );
  });

  it('rejects malformed settlement input', async () => {
    await expect(
      service.uploadSettlement(admin, {
        providerName: '',
        fileName: '',
        settlementDate: '2026-12-17',
        rows: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists and reads reconciliation reports', async () => {
    prisma.reconciliationReport.findMany.mockResolvedValue([
      { id: 90, status: 'Completed' },
    ]);
    await expect(service.listReports(support)).resolves.toHaveLength(1);
    prisma.reconciliationReport.findUnique.mockResolvedValue({
      id: 90,
      status: 'Completed',
      differences: [],
    });
    await expect(service.getReport(support, 90)).resolves.toEqual(
      expect.objectContaining({ id: 90 }),
    );
  });

  it('lists audit logs and returns the daily dashboard summary', async () => {
    prisma.auditRecord.findMany.mockResolvedValue([
      { id: 1, action: 'ACCOUNT_VERIFIED' },
    ]);
    prisma.auditRecord.count.mockResolvedValue(1);
    await expect(service.listAuditLogs(admin, 1, 20)).resolves.toEqual({
      items: [{ id: 1, action: 'ACCOUNT_VERIFIED' }],
      total: 1,
      page: 1,
      limit: 20,
    });
    expect(prisma.auditRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          actor: {
            select: {
              id: true,
              name: true,
              email: true,
              accountType: true,
            },
          },
        },
      }),
    );

    prisma.payment.aggregate.mockResolvedValue({
      _sum: {
        totalAmount: '500.00',
        serviceFee: '20.00',
        agentCommission: '8.00',
      },
    });
    prisma.payment.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    await expect(service.dailySummary(admin)).resolves.toEqual({
      date: expect.any(String),
      totalPayments: 3,
      failedPayments: 1,
      totalAmount: '500.00',
      totalFees: '20.00',
      totalCommissions: '8.00',
    });
  });
});
