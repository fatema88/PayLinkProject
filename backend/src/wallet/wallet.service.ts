import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AccountType,
  PaymentMethod,
  PaymentStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  parseCreateTopUpInput,
  type PaginationInput,
} from './wallet.dto';
import type {
  CreateTopUpResponse,
  PaginationResponse,
  TopUpResponse,
  WalletLedgerEntryResponse,
  WalletResponse,
  WalletTransactionResponse,
} from './wallet.types';

const TOP_UP_SELECT = {
  id: true,
  walletId: true,
  amount: true,
  paymentMethod: true,
  status: true,
  reference: true,
  createdAt: true,
} as const;

const LEDGER_ENTRY_SELECT = {
  id: true,
  walletId: true,
  paymentId: true,
  topUpId: true,
  entryType: true,
  balanceType: true,
  amount: true,
  createdAt: true,
  topUp: { select: { reference: true } },
  payment: { select: { id: true, billerReference: true } },
} as const;

const PAYMENT_FUNDS_HOLD = 'PaymentFundsHold';
const PAYMENT_FUNDS_CAPTURE = 'PaymentFundsCapture';
const PAYMENT_FUNDS_RELEASE = 'PaymentFundsRelease';
const PAYMENT_FUNDS_ENTRY_TYPES = new Set([
  PAYMENT_FUNDS_HOLD,
  PAYMENT_FUNDS_CAPTURE,
  PAYMENT_FUNDS_RELEASE,
]);
const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');

type PaymentFundsEntry = {
  walletId: number;
  paymentId: number | null;
  entryType: string;
  balanceType: string;
  amount: Prisma.Decimal;
};

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  async holdFunds(
    tx: Prisma.TransactionClient,
    paymentId: number,
    walletId: number,
    amount: Prisma.Decimal,
  ): Promise<void> {
    const payment = await this.lockPaymentAndWallet(
      tx,
      paymentId,
      walletId,
      amount,
    );
    const entries = await this.getPaymentFundsEntries(
      tx,
      paymentId,
      walletId,
    );
    const held = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_HOLD,
      paymentId,
      walletId,
      [
        { balanceType: 'Available', amount: amount.negated() },
        { balanceType: 'Held', amount },
      ],
    );
    const captured = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_CAPTURE,
      paymentId,
      walletId,
      [{ balanceType: 'Held', amount: amount.negated() }],
    );
    const released = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_RELEASE,
      paymentId,
      walletId,
      [
        { balanceType: 'Held', amount: amount.negated() },
        { balanceType: 'Available', amount },
      ],
    );

    if (captured && released) {
      throw new ConflictException('Payment funds have conflicting final operations.');
    }
    if (held) {
      return;
    }
    if (captured || released) {
      throw new ConflictException('Payment funds have already been finalized.');
    }
    if (payment.status !== PaymentStatus.Initiated) {
      throw new ConflictException(
        'Funds can only be held for an initiated payment.',
      );
    }

    const balances = await tx.ledgerEntry.groupBy({
      by: ['balanceType'],
      where: { walletId },
      _sum: { amount: true },
    });
    const availableBalance =
      balances.find((balance) => balance.balanceType === 'Available')?._sum
        .amount ?? new Prisma.Decimal(0);

    if (availableBalance.lt(amount)) {
      throw new BadRequestException('Insufficient available funds.');
    }

    await tx.ledgerEntry.createMany({
      data: [
        {
          walletId,
          paymentId,
          entryType: PAYMENT_FUNDS_HOLD,
          balanceType: 'Available',
          amount: amount.negated(),
        },
        {
          walletId,
          paymentId,
          entryType: PAYMENT_FUNDS_HOLD,
          balanceType: 'Held',
          amount,
        },
      ],
    });
  }

  async creditAgentCommission(
    tx: Prisma.TransactionClient,
    paymentId: number,
    agentWalletId: number,
    agentAccountId: number,
    commission: Prisma.Decimal,
  ): Promise<void> {
    if (
      !Number.isSafeInteger(paymentId) ||
      paymentId <= 0 ||
      !Number.isSafeInteger(agentWalletId) ||
      agentWalletId <= 0 ||
      !Number.isSafeInteger(agentAccountId) ||
      agentAccountId <= 0 ||
      !commission.isFinite() ||
      commission.lt(0) ||
      commission.decimalPlaces() > 2
    ) {
      throw new BadRequestException(
        'Agent commission arguments are invalid.',
      );
    }

    const existing = await tx.ledgerEntry.findFirst({
      where: {
        walletId: agentWalletId,
        paymentId,
        entryType: 'AgentCommissionCredit',
      },
      select: { id: true },
    });
    if (existing) {
      return;
    }

    await tx.ledgerEntry.create({
      data: {
        walletId: agentWalletId,
        paymentId,
        entryType: 'AgentCommissionCredit',
        balanceType: 'Available',
        amount: commission,
      },
    });
    await tx.auditRecord.create({
      data: {
        actorAccountId: agentAccountId,
        action: 'AGENT_COMMISSION_CREDIT',
        entityType: 'Payment',
        entityId: paymentId,
        reason: 'agent_commission_on_completed_payment',
        details: {
          commission: commission.toFixed(2),
          agentWalletId,
        },
      },
    });
  }

  async captureHeldFunds(
    tx: Prisma.TransactionClient,
    paymentId: number,
    walletId: number,
    amount: Prisma.Decimal,
  ): Promise<void> {
    const payment = await this.lockPaymentAndWallet(
      tx,
      paymentId,
      walletId,
      amount,
    );
    if (payment.status === PaymentStatus.Unknown) {
      throw new ConflictException(
        'Funds cannot be captured while the payment outcome is unknown.',
      );
    }

    const entries = await this.getPaymentFundsEntries(
      tx,
      paymentId,
      walletId,
    );
    const held = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_HOLD,
      paymentId,
      walletId,
      [
        { balanceType: 'Available', amount: amount.negated() },
        { balanceType: 'Held', amount },
      ],
    );
    const captured = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_CAPTURE,
      paymentId,
      walletId,
      [{ balanceType: 'Held', amount: amount.negated() }],
    );
    const released = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_RELEASE,
      paymentId,
      walletId,
      [
        { balanceType: 'Held', amount: amount.negated() },
        { balanceType: 'Available', amount },
      ],
    );

    if (released) {
      throw new ConflictException('Released funds cannot be captured.');
    }
    if (!held) {
      throw new ConflictException('Payment funds have not been held.');
    }
    if (captured) {
      return;
    }
    if (payment.status !== PaymentStatus.Completed) {
      throw new ConflictException(
        'Funds can only be captured for a completed payment.',
      );
    }

    await tx.ledgerEntry.create({
      data: {
        walletId,
        paymentId,
        entryType: PAYMENT_FUNDS_CAPTURE,
        balanceType: 'Held',
        amount: amount.negated(),
      },
    });
  }

  async releaseHeldFunds(
    tx: Prisma.TransactionClient,
    paymentId: number,
    walletId: number,
    amount: Prisma.Decimal,
  ): Promise<void> {
    const payment = await this.lockPaymentAndWallet(
      tx,
      paymentId,
      walletId,
      amount,
    );
    if (payment.status === PaymentStatus.Unknown) {
      throw new ConflictException(
        'Funds cannot be released while the payment outcome is unknown.',
      );
    }

    const entries = await this.getPaymentFundsEntries(
      tx,
      paymentId,
      walletId,
    );
    const held = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_HOLD,
      paymentId,
      walletId,
      [
        { balanceType: 'Available', amount: amount.negated() },
        { balanceType: 'Held', amount },
      ],
    );
    const captured = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_CAPTURE,
      paymentId,
      walletId,
      [{ balanceType: 'Held', amount: amount.negated() }],
    );
    const released = hasPaymentFundsOperation(
      entries,
      PAYMENT_FUNDS_RELEASE,
      paymentId,
      walletId,
      [
        { balanceType: 'Held', amount: amount.negated() },
        { balanceType: 'Available', amount },
      ],
    );

    if (captured) {
      throw new ConflictException('Captured funds cannot be released.');
    }
    if (!held) {
      throw new ConflictException('Payment funds have not been held.');
    }
    if (released) {
      return;
    }
    if (
      payment.status !== PaymentStatus.Failed &&
      payment.status !== PaymentStatus.Rejected
    ) {
      throw new ConflictException(
        'Funds can only be released after a confirmed payment failure.',
      );
    }

    await tx.ledgerEntry.createMany({
      data: [
        {
          walletId,
          paymentId,
          entryType: PAYMENT_FUNDS_RELEASE,
          balanceType: 'Held',
          amount: amount.negated(),
        },
        {
          walletId,
          paymentId,
          entryType: PAYMENT_FUNDS_RELEASE,
          balanceType: 'Available',
          amount,
        },
      ],
    });
  }

  async getWallet(accountId: number): Promise<WalletResponse> {
    const wallet = await this.requireWallet(accountId);
    return this.getWalletSnapshot(wallet);
  }

  async getTransactions(
    accountId: number,
    pagination: PaginationInput,
  ): Promise<PaginationResponse<WalletTransactionResponse>> {
    const { entries, total, page, limit } = await this.findLedgerEntries(
      accountId,
      pagination,
    );

    return {
      items: entries.map((entry) => ({
        id: entry.id,
        date: entry.createdAt,
        type: entry.entryType,
        balanceType: entry.balanceType,
        amount: entry.amount.toFixed(2),
        reference: getReference(entry),
      })),
      page,
      limit,
      total,
    };
  }

  async getLedger(
    accountId: number,
    pagination: PaginationInput,
  ): Promise<PaginationResponse<WalletLedgerEntryResponse>> {
    const { entries, total, page, limit } = await this.findLedgerEntries(
      accountId,
      pagination,
    );

    return {
      items: entries.map((entry) => ({
        id: entry.id,
        walletId: entry.walletId,
        paymentId: entry.paymentId,
        topUpId: entry.topUpId,
        entryType: entry.entryType,
        balanceType: entry.balanceType,
        amount: entry.amount.toFixed(2),
        reference: getReference(entry),
        createdAt: entry.createdAt,
      })),
      page,
      limit,
      total,
    };
  }

  async createTopUp(
    actor: AuthenticatedAccount,
    input: unknown,
  ): Promise<CreateTopUpResponse> {
    const topUpInput = parseCreateTopUpInput(input);
    const targetWallet = await this.findTopUpWallet(actor, topUpInput);
    const declined =
      topUpInput.paymentMethod === PaymentMethod.SimulatedCard &&
      topUpInput.simulatedCardResult === 'Declined';
    const status = declined ? 'Declined' : 'Completed';

    const topUp = await this.prisma.$transaction(async (transaction) => {
      const createdTopUp = await transaction.topUp.create({
        data: {
          walletId: targetWallet.id,
          amount: topUpInput.amount,
          paymentMethod: topUpInput.paymentMethod,
          status,
          reference: `TOPUP-${randomUUID()}`,
        },
        select: TOP_UP_SELECT,
      });

      if (!declined) {
        await transaction.ledgerEntry.create({
          data: {
            walletId: targetWallet.id,
            topUpId: createdTopUp.id,
            entryType: 'TopUpCredit',
            balanceType: 'Available',
            amount: topUpInput.amount,
          },
        });
      }

      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'WALLET_TOP_UP',
          entityType: 'TopUp',
          entityId: createdTopUp.id,
          reason: declined
            ? 'simulated_card_declined'
            : topUpInput.paymentMethod === PaymentMethod.AgentCash
              ? 'agent_cash_received'
              : 'simulated_card_approved',
          details: {
            amount: topUpInput.amount,
            currency: targetWallet.currency,
            paymentMethod: topUpInput.paymentMethod,
            status,
          },
        },
      });

      return createdTopUp;
    });

    return {
      topUp: serializeTopUp(topUp),
      wallet: await this.getWalletSnapshot(targetWallet),
      ...(declined
        ? { declineReason: 'The simulated card was declined.' }
        : {}),
    };
  }

  async getTopUp(
    actor: AuthenticatedAccount,
    topUpId: number,
  ): Promise<TopUpResponse> {
    const topUp = await this.prisma.topUp.findUnique({
      where: { id: topUpId },
      select: {
        ...TOP_UP_SELECT,
        wallet: { select: { accountId: true } },
      },
    });

    if (!topUp) {
      throw new NotFoundException('Top-up not found.');
    }

    if (topUp.wallet.accountId !== actor.id) {
      const initiatedByActor = await this.prisma.auditRecord.findFirst({
        where: {
          actorAccountId: actor.id,
          action: 'WALLET_TOP_UP',
          entityType: 'TopUp',
          entityId: topUp.id,
        },
        select: { id: true },
      });

      if (!initiatedByActor) {
        throw new NotFoundException('Top-up not found.');
      }
    }

    return serializeTopUp(topUp);
  }

  private async findTopUpWallet(
    actor: AuthenticatedAccount,
    input: ReturnType<typeof parseCreateTopUpInput>,
  ): Promise<{ id: number; currency: string }> {
    if (input.paymentMethod === PaymentMethod.SimulatedCard) {
      if (actor.accountType !== AccountType.Customer) {
        throw new ForbiddenException(
          'Only customers can use SimulatedCard top-ups.',
        );
      }

      return this.requireWallet(actor.id);
    }

    if (actor.accountType !== AccountType.Agent) {
      throw new ForbiddenException(
        'Only agents can confirm AgentCash top-ups.',
      );
    }

    const agent = await this.prisma.agent.findUnique({
      where: { accountId: actor.id },
      select: { id: true },
    });
    if (!agent) {
      throw new ForbiddenException('The authenticated account is not an agent.');
    }

    if (input.customerAccountId === undefined) {
      throw new BadRequestException(
        'customerAccountId is required for AgentCash top-ups.',
      );
    }

    const customer = await this.prisma.account.findUnique({
      where: { id: input.customerAccountId },
      select: {
        accountType: true,
        status: true,
        wallet: { select: { id: true, currency: true } },
      },
    });

    if (
      !customer ||
      customer.accountType !== AccountType.Customer ||
      customer.status !== AccountStatus.Active ||
      !customer.wallet
    ) {
      throw new NotFoundException('Customer wallet not found.');
    }

    return customer.wallet;
  }

  private async requireWallet(
    accountId: number,
  ): Promise<{ id: number; currency: string }> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { accountId },
      select: { id: true, currency: true },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found for this account.');
    }

    return wallet;
  }

  private async lockPaymentAndWallet(
    tx: Prisma.TransactionClient,
    paymentId: number,
    walletId: number,
    amount: Prisma.Decimal,
  ): Promise<{
    walletId: number;
    totalAmount: Prisma.Decimal;
    status: PaymentStatus;
  }> {
    validateFundsArguments(paymentId, walletId, amount);

    const lockedPayments = await tx.$queryRaw<Array<{ payment_id: number }>>`
      SELECT "payment_id"
      FROM "payment"
      WHERE "payment_id" = ${paymentId}
      FOR UPDATE
    `;
    if (lockedPayments.length === 0) {
      throw new NotFoundException('Payment not found.');
    }

    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { walletId: true, totalAmount: true, status: true },
    });
    if (!payment || payment.walletId !== walletId) {
      throw new NotFoundException('Payment not found for this wallet.');
    }
    if (!payment.totalAmount.eq(amount)) {
      throw new ConflictException(
        'Amount does not match the persisted payment total.',
      );
    }

    const lockedWallets = await tx.$queryRaw<Array<{ wallet_id: number }>>`
      SELECT "wallet_id"
      FROM "wallet"
      WHERE "wallet_id" = ${walletId}
      FOR UPDATE
    `;
    if (lockedWallets.length === 0) {
      throw new NotFoundException('Wallet not found.');
    }

    return payment;
  }

  private async getPaymentFundsEntries(
    tx: Prisma.TransactionClient,
    paymentId: number,
    walletId: number,
  ): Promise<PaymentFundsEntry[]> {
    const entries = await tx.ledgerEntry.findMany({
      where: { paymentId },
      select: {
        walletId: true,
        paymentId: true,
        entryType: true,
        balanceType: true,
        amount: true,
      },
    });
    for (const entry of entries) {
      if (!entry.entryType.startsWith('PaymentFunds')) {
        continue;
      }
      if (
        !PAYMENT_FUNDS_ENTRY_TYPES.has(entry.entryType) ||
        entry.paymentId !== paymentId ||
        entry.walletId !== walletId ||
        !entry.amount.isFinite()
      ) {
        throw new ConflictException(
          'Existing payment ledger entries are inconsistent.',
        );
      }
    }
    return entries;
  }

  private async getWalletSnapshot(wallet: {
    id: number;
    currency: string;
  }): Promise<WalletResponse> {
    const balances = await this.prisma.ledgerEntry.groupBy({
      by: ['balanceType'],
      where: { walletId: wallet.id },
      _sum: { amount: true },
    });
    const availableBalance = balances.find(
      (balance) => balance.balanceType === 'Available',
    )?._sum.amount;
    const heldBalance = balances.find(
      (balance) => balance.balanceType === 'Held',
    )?._sum.amount;

    return {
      id: wallet.id,
      currency: wallet.currency,
      availableBalance: availableBalance?.toFixed(2) ?? '0.00',
      heldBalance: heldBalance?.toFixed(2) ?? '0.00',
    };
  }

  private async findLedgerEntries(
    accountId: number,
    pagination: PaginationInput,
  ) {
    const wallet = await this.requireWallet(accountId);
    const where = { walletId: wallet.id };
    const skip = (pagination.page - 1) * pagination.limit;

    const [entries, total] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pagination.limit,
        select: LEDGER_ENTRY_SELECT,
      }),
      this.prisma.ledgerEntry.count({ where }),
    ]);

    return {
      entries,
      total,
      page: pagination.page,
      limit: pagination.limit,
    };
  }
}

function validateFundsArguments(
  paymentId: number,
  walletId: number,
  amount: Prisma.Decimal,
): void {
  if (
    !Number.isSafeInteger(paymentId) ||
    paymentId <= 0 ||
    !Number.isSafeInteger(walletId) ||
    walletId <= 0
  ) {
    throw new BadRequestException(
      'paymentId and walletId must be positive safe integers.',
    );
  }
  if (
    !amount.isFinite() ||
    !amount.gt(0) ||
    amount.decimalPlaces() > 2 ||
    amount.gt(MAX_DECIMAL_12_2)
  ) {
    throw new BadRequestException(
      'amount must be positive and fit the Decimal(12,2) range.',
    );
  }
}

function hasPaymentFundsOperation(
  entries: PaymentFundsEntry[],
  entryType: string,
  paymentId: number,
  walletId: number,
  expected: { balanceType: string; amount: Prisma.Decimal }[],
): boolean {
  const operationEntries = entries.filter(
    (entry) => entry.entryType === entryType,
  );
  if (operationEntries.length === 0) {
    return false;
  }

  const matches =
    operationEntries.length === expected.length &&
    operationEntries.every(
      (entry) =>
        entry.paymentId === paymentId && entry.walletId === walletId,
    ) &&
    expected.every(
      (expectedEntry) =>
        operationEntries.filter(
          (entry) =>
            entry.balanceType === expectedEntry.balanceType &&
            entry.amount.eq(expectedEntry.amount),
        ).length === 1,
    );

  if (!matches) {
    throw new ConflictException(
      'Existing payment ledger entries are inconsistent.',
    );
  }
  return true;
}

function serializeTopUp(topUp: {
  id: number;
  walletId: number;
  amount: { toFixed: (decimalPlaces: number) => string };
  paymentMethod: PaymentMethod;
  status: string;
  reference: string;
  createdAt: Date;
}): TopUpResponse {
  return {
    id: topUp.id,
    walletId: topUp.walletId,
    amount: topUp.amount.toFixed(2),
    paymentMethod: topUp.paymentMethod,
    status: topUp.status,
    reference: topUp.reference,
    createdAt: topUp.createdAt,
  };
}

function getReference(entry: {
  id: number;
  topUp: { reference: string } | null;
  payment: { id: number; billerReference: string | null } | null;
}): string {
  return (
    entry.topUp?.reference ??
    entry.payment?.billerReference ??
    (entry.payment ? `PAY-${entry.payment.id}` : `LEDGER-${entry.id}`)
  );
}
