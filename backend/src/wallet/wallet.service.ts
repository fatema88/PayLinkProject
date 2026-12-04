import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  AccountType,
  PaymentMethod,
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

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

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
