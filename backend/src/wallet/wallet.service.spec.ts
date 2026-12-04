import { ForbiddenException } from '@nestjs/common';
import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  AccountType,
  PaymentMethod,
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
});
