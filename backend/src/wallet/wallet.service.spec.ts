import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AccountType,
  PaymentMethod,
  PaymentStatus,
  VerificationLevel,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { WalletService } from './wallet.service';

type AsyncMock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;

interface WalletTransaction {
  topUp: { create: AsyncMock };
  ledgerEntry: { create: AsyncMock };
  auditRecord: { create: AsyncMock };
}

type TransactionOperation = (
  transaction: WalletTransaction,
) => Promise<unknown>;
type TransactionMock = jest.Mock<
  (operation: TransactionOperation) => Promise<unknown>
>;

interface FundsLedgerEntry {
  walletId: number;
  paymentId: number | null;
  entryType: string;
  balanceType: string;
  amount: Prisma.Decimal;
}

interface FundsTransaction {
  tx: Prisma.TransactionClient;
  entries: FundsLedgerEntry[];
  paymentFindUnique: AsyncMock;
  queryRaw: AsyncMock;
}

describe('WalletService', () => {
  let service: WalletService;
  let prisma: {
    wallet: { findUnique: AsyncMock };
    account: { findUnique: AsyncMock };
    agent: { findUnique: AsyncMock };
    ledgerEntry: {
      groupBy: AsyncMock;
      findMany: AsyncMock;
      count: AsyncMock;
      create: AsyncMock;
    };
    topUp: { create: AsyncMock; findUnique: AsyncMock };
    auditRecord: { create: AsyncMock; findFirst: AsyncMock };
    $transaction: TransactionMock;
  };
  let transaction: WalletTransaction;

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

  const agent: AuthenticatedAccount = {
    ...customer,
    id: 22,
    name: 'Agent',
    email: 'agent@example.com',
    phone: '+201012345679',
    accountType: AccountType.Agent,
  };

  beforeEach(async () => {
    transaction = {
      topUp: { create: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
      ledgerEntry: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      auditRecord: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
    };
    prisma = {
      wallet: { findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
      account: { findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
      agent: { findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
      ledgerEntry: {
        groupBy: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        count: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      topUp: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      auditRecord: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      $transaction: jest
        .fn<(operation: TransactionOperation) => Promise<unknown>>()
        .mockImplementation((operation) => operation(transaction)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WalletService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(WalletService);
  });

  it('computes available and held balances from ledger entries', async () => {
    prisma.wallet.findUnique.mockResolvedValue({ id: 9, currency: 'EGP' });
    prisma.ledgerEntry.groupBy.mockResolvedValue([
      { balanceType: 'Available', _sum: { amount: { toFixed: () => '200.00' } } },
      { balanceType: 'Held', _sum: { amount: { toFixed: () => '25.00' } } },
    ]);

    await expect(service.getWallet(customer.id)).resolves.toEqual({
      id: 9,
      currency: 'EGP',
      availableBalance: '200.00',
      heldBalance: '25.00',
    });
  });

  it('credits a simulated card top-up and writes its ledger and audit records', async () => {
    const createdAt = new Date('2026-02-01T00:00:00.000Z');
    transaction.topUp.create.mockResolvedValue({
      id: 41,
      walletId: 9,
      amount: { toFixed: () => '200.00' },
      paymentMethod: PaymentMethod.SimulatedCard,
      status: 'Completed',
      reference: 'TOPUP-41',
      createdAt,
    });
    prisma.wallet.findUnique.mockResolvedValue({ id: 9, currency: 'EGP' });
    prisma.ledgerEntry.groupBy.mockResolvedValue([
      { balanceType: 'Available', _sum: { amount: { toFixed: () => '200.00' } } },
    ]);

    const response = await service.createTopUp(customer, {
      amount: 200,
      paymentMethod: PaymentMethod.SimulatedCard,
    });

    expect(response.topUp).toEqual({
      id: 41,
      walletId: 9,
      amount: '200.00',
      paymentMethod: PaymentMethod.SimulatedCard,
      status: 'Completed',
      reference: 'TOPUP-41',
      createdAt,
    });
    expect(response.wallet.availableBalance).toBe('200.00');
    expect(transaction.ledgerEntry.create).toHaveBeenCalledWith({
      data: {
        walletId: 9,
        topUpId: 41,
        entryType: 'TopUpCredit',
        balanceType: 'Available',
        amount: '200.00',
      },
    });
    expect(transaction.auditRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorAccountId: customer.id,
          entityId: 41,
          action: 'WALLET_TOP_UP',
        }),
      }),
    );
  });

  it('records a declined simulated card without creating a ledger entry', async () => {
    transaction.topUp.create.mockResolvedValue({
      id: 42,
      walletId: 9,
      amount: { toFixed: () => '200.00' },
      paymentMethod: PaymentMethod.SimulatedCard,
      status: 'Declined',
      reference: 'TOPUP-42',
      createdAt: new Date('2026-02-02T00:00:00.000Z'),
    });
    prisma.wallet.findUnique.mockResolvedValue({ id: 9, currency: 'EGP' });
    prisma.ledgerEntry.groupBy.mockResolvedValue([]);

    const response = await service.createTopUp(customer, {
      amount: '200.00',
      paymentMethod: PaymentMethod.SimulatedCard,
      simulatedCardResult: 'Declined',
    });

    expect(response.topUp.status).toBe('Declined');
    expect(response.declineReason).toBe('The simulated card was declined.');
    expect(response.wallet.availableBalance).toBe('0.00');
    expect(transaction.ledgerEntry.create).not.toHaveBeenCalled();
    expect(transaction.auditRecord.create).toHaveBeenCalled();
  });

  it('lets an authenticated agent deposit cash into an active customer wallet', async () => {
    transaction.topUp.create.mockResolvedValue({
      id: 43,
      walletId: 9,
      amount: { toFixed: () => '50.00' },
      paymentMethod: PaymentMethod.AgentCash,
      status: 'Completed',
      reference: 'TOPUP-43',
      createdAt: new Date('2026-02-03T00:00:00.000Z'),
    });
    prisma.agent.findUnique.mockResolvedValue({ id: 3 });
    prisma.account.findUnique.mockResolvedValue({
      accountType: AccountType.Customer,
      status: AccountStatus.Active,
      wallet: { id: 9, currency: 'EGP' },
    });
    prisma.ledgerEntry.groupBy.mockResolvedValue([]);

    const response = await service.createTopUp(agent, {
      amount: 50,
      paymentMethod: PaymentMethod.AgentCash,
      customerAccountId: customer.id,
    });

    expect(response.topUp.paymentMethod).toBe(PaymentMethod.AgentCash);
    expect(transaction.auditRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ actorAccountId: agent.id }),
      }),
    );
  });

  it('does not allow customers to confirm AgentCash top-ups', async () => {
    await expect(
      service.createTopUp(customer, {
        amount: 50,
        paymentMethod: PaymentMethod.AgentCash,
        customerAccountId: customer.id,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(prisma.account.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('holds available funds using signed Decimal ledger entries and row locks', async () => {
    const funds = createFundsTransaction();

    await service.holdFunds(
      funds.tx,
      51,
      9,
      new Prisma.Decimal('25.00'),
    );

    expect(paymentEntries(funds.entries)).toEqual([
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Available',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Held',
        amount: new Prisma.Decimal('25.00'),
      },
    ]);
    expect(funds.queryRaw).toHaveBeenCalledTimes(2);
    const lockQueries = funds.queryRaw.mock.calls.map((call) =>
      String(call[0]),
    );
    expect(lockQueries[0]).toContain('FROM "payment"');
    expect(lockQueries[0]).toContain('WHERE "payment_id"');
    expect(lockQueries[1]).toContain('FROM "wallet"');
    expect(lockQueries[1]).toContain('WHERE "wallet_id"');
    expect(lockQueries.every((query) => query.includes('FOR UPDATE'))).toBe(
      true,
    );
  });

  it('rejects a hold when available funds are insufficient', async () => {
    const funds = createFundsTransaction({ available: '24.99' });

    await expect(
      service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paymentEntries(funds.entries)).toHaveLength(0);
  });

  it('does not duplicate ledger entries for a repeated identical hold', async () => {
    const funds = createFundsTransaction();

    await service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('25.00'));
    await service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('25.00'));

    expect(paymentEntries(funds.entries)).toHaveLength(2);
  });

  it('rejects a partial existing hold instead of creating the missing leg', async () => {
    const funds = createFundsTransaction();
    funds.entries.push({
      walletId: 9,
      paymentId: 51,
      entryType: 'PaymentFundsHold',
      balanceType: 'Available',
      amount: new Prisma.Decimal('-25.00'),
    });

    await expect(
      service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(1);
  });

  it('rejects duplicated entries in an existing hold', async () => {
    const funds = createFundsTransaction();
    funds.entries.push(
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Available',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Available',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Held',
        amount: new Prisma.Decimal('25.00'),
      },
    );

    await expect(
      service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(3);
  });

  it('rejects mismatched amount or wallet in existing hold entries', async () => {
    const wrongAmount = createFundsTransaction();
    wrongAmount.entries.push(
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Available',
        amount: new Prisma.Decimal('-24.99'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Held',
        amount: new Prisma.Decimal('25.00'),
      },
    );
    const wrongWallet = createFundsTransaction();
    wrongWallet.entries.push(
      {
        walletId: 10,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Available',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsHold',
        balanceType: 'Held',
        amount: new Prisma.Decimal('25.00'),
      },
    );

    await expect(
      service.holdFunds(wrongAmount.tx, 51, 9, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.holdFunds(wrongWallet.tx, 51, 9, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(wrongAmount.entries)).toHaveLength(2);
    expect(paymentEntries(wrongWallet.entries)).toHaveLength(2);
  });

  it('rejects an unknown payment-funds ledger marker', async () => {
    const funds = createFundsTransaction();
    funds.entries.push({
      walletId: 9,
      paymentId: 51,
      entryType: 'PaymentFundsUnexpected',
      balanceType: 'Held',
      amount: new Prisma.Decimal('25.00'),
    });

    await expect(
      service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(1);
  });

  it('captures held funds once for a completed payment', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Completed }),
    );

    await service.captureHeldFunds(funds.tx, 51, 9, amount);
    await service.captureHeldFunds(funds.tx, 51, 9, amount);

    expect(paymentEntries(funds.entries)).toHaveLength(3);
    expect(paymentEntries(funds.entries)[2]).toMatchObject({
      entryType: 'PaymentFundsCapture',
      balanceType: 'Held',
      amount: new Prisma.Decimal('-25.00'),
    });
  });

  it('rejects malformed existing capture entries', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Completed }),
    );
    funds.entries.push({
      walletId: 9,
      paymentId: 51,
      entryType: 'PaymentFundsCapture',
      balanceType: 'Held',
      amount: new Prisma.Decimal('-24.99'),
    });

    await expect(
      service.captureHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(3);
  });

  it('rejects duplicate existing capture entries', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Completed }),
    );
    funds.entries.push(
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsCapture',
        balanceType: 'Held',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsCapture',
        balanceType: 'Held',
        amount: new Prisma.Decimal('-25.00'),
      },
    );

    await expect(
      service.captureHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(4);
  });

  it('releases held funds once after a confirmed failure', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Failed }),
    );

    await service.releaseHeldFunds(funds.tx, 51, 9, amount);
    await service.releaseHeldFunds(funds.tx, 51, 9, amount);

    expect(paymentEntries(funds.entries)).toHaveLength(4);
    expect(paymentEntries(funds.entries).slice(2)).toEqual([
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Held',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Available',
        amount: new Prisma.Decimal('25.00'),
      },
    ]);
  });

  it('rejects a partial existing release instead of creating the missing leg', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Failed }),
    );
    funds.entries.push({
      walletId: 9,
      paymentId: 51,
      entryType: 'PaymentFundsRelease',
      balanceType: 'Held',
      amount: new Prisma.Decimal('-25.00'),
    });

    await expect(
      service.releaseHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(3);
  });

  it('rejects duplicate existing release entries', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Failed }),
    );
    funds.entries.push(
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Held',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Available',
        amount: new Prisma.Decimal('25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Available',
        amount: new Prisma.Decimal('25.00'),
      },
    );

    await expect(
      service.releaseHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(5);
  });

  it('rejects capture after release', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Failed }),
    );
    await service.releaseHeldFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Completed }),
    );

    await expect(
      service.captureHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(4);
  });

  it('rejects release after capture', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Completed }),
    );
    await service.captureHeldFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Failed }),
    );

    await expect(
      service.releaseHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(3);
  });

  it('rejects conflicting capture and release ledger operations', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Completed }),
    );
    await service.captureHeldFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Failed }),
    );
    funds.entries.push(
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Held',
        amount: new Prisma.Decimal('-25.00'),
      },
      {
        walletId: 9,
        paymentId: 51,
        entryType: 'PaymentFundsRelease',
        balanceType: 'Available',
        amount: new Prisma.Decimal('25.00'),
      },
    );

    await expect(
      service.releaseHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(5);
  });

  it('rejects capture or release without an existing hold', async () => {
    const captureFunds = createFundsTransaction({
      status: PaymentStatus.Completed,
    });
    const releaseFunds = createFundsTransaction({
      status: PaymentStatus.Failed,
    });
    const amount = new Prisma.Decimal('25.00');

    await expect(
      service.captureHeldFunds(captureFunds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.releaseHeldFunds(releaseFunds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('keeps funds held when the payment outcome is unknown', async () => {
    const funds = createFundsTransaction();
    const amount = new Prisma.Decimal('25.00');
    await service.holdFunds(funds.tx, 51, 9, amount);
    funds.paymentFindUnique.mockResolvedValue(
      paymentRecord({ status: PaymentStatus.Unknown }),
    );

    await expect(
      service.releaseHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.captureHeldFunds(funds.tx, 51, 9, amount),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(2);
  });

  it('rejects mismatched wallet and amount', async () => {
    const funds = createFundsTransaction();

    await expect(
      service.holdFunds(funds.tx, 51, 10, new Prisma.Decimal('25.00')),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.holdFunds(funds.tx, 51, 9, new Prisma.Decimal('24.99')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentEntries(funds.entries)).toHaveLength(0);
  });
});

function createFundsTransaction(options: {
  available?: string;
  status?: PaymentStatus;
} = {}): FundsTransaction {
  const paymentId = 51;
  const walletId = 9;
  const entries: FundsLedgerEntry[] = [
    {
      walletId,
      paymentId: null,
      entryType: 'TopUpCredit',
      balanceType: 'Available',
      amount: new Prisma.Decimal(options.available ?? '100.00'),
    },
  ];
  const queryRaw = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue([{ payment_id: paymentId, wallet_id: walletId }]);
  const paymentFindUnique = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue(paymentRecord({ status: options.status }));
  const ledgerEntryFindMany = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockImplementation(async () => paymentEntries(entries));
  const ledgerEntryGroupBy = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockImplementation(async () => {
      const available = entries
        .filter(
          (entry) =>
            entry.walletId === walletId &&
            entry.balanceType === 'Available',
        )
        .reduce(
          (balance, entry) => balance.add(entry.amount),
          new Prisma.Decimal(0),
        );
      return [{ balanceType: 'Available', _sum: { amount: available } }];
    });
  const ledgerEntryCreate = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockImplementation(async (...args) => {
      const data = (args[0] as { data: FundsLedgerEntry }).data;
      entries.push(data);
      return data;
    });
  const ledgerEntryCreateMany = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockImplementation(async (...args) => {
      const data = (args[0] as { data: FundsLedgerEntry[] }).data;
      entries.push(...data);
      return { count: data.length };
    });

  const tx = {
    $queryRaw: queryRaw,
    payment: { findUnique: paymentFindUnique },
    ledgerEntry: {
      findMany: ledgerEntryFindMany,
      groupBy: ledgerEntryGroupBy,
      create: ledgerEntryCreate,
      createMany: ledgerEntryCreateMany,
    },
  } as unknown as Prisma.TransactionClient;

  return { tx, entries, paymentFindUnique, queryRaw };
}

function paymentRecord(options: { status?: PaymentStatus } = {}) {
  return {
    walletId: 9,
    totalAmount: new Prisma.Decimal('25.00'),
    status: options.status ?? PaymentStatus.Initiated,
  };
}

function paymentEntries(entries: FundsLedgerEntry[]): FundsLedgerEntry[] {
  return entries.filter((entry) => entry.paymentId === 51);
}
