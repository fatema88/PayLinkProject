import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountType,
  BillerStatus,
  PaymentStatus,
  ServiceStatus,
} from '../../generated/prisma/enums';
import { BillerAdapterFactory } from '../billers/biller-adapter.factory';
import type { BillerPaymentResult } from '../billers/biller-adapters';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  getBillInquiryFingerprintSecret,
  matchesBillInquiryFingerprint,
} from '../bill-inquiries/bill-inquiry-fingerprint';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';
import type {
  CreatePaymentInput,
  PaymentPaginationInput,
} from './payments.dto';

const PAYMENT_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');
const PAYMENT_SELECT = {
  id: true,
  serviceId: true,
  billAmount: true,
  serviceFee: true,
  totalAmount: true,
  status: true,
  billerReference: true,
  createdAt: true,
} as const;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterFactory: BillerAdapterFactory,
    private readonly walletService: WalletService,
  ) {}

  async createPayment(
    actor: AuthenticatedAccount,
    input: CreatePaymentInput,
  ) {
    ensureCustomer(actor);
    const now = new Date();
    const prepared = await this.prisma.$transaction(async (tx) => {
      const walletRows = await tx.$queryRaw<{ wallet_id: number }[]>`
        SELECT "wallet_id"
        FROM "wallet"
        WHERE "account_id" = ${actor.id}
        FOR UPDATE
      `;
      const wallet = walletRows[0];
      if (!wallet) {
        throw new NotFoundException('Customer wallet not found.');
      }

      const existing = await tx.paymentIdempotency.findUnique({
        where: {
          customerAccountId_idempotencyKey: {
            customerAccountId: actor.id,
            idempotencyKey: input.idempotencyKey,
          },
        },
        include: { payment: true },
      });

      if (existing && existing.expiresAt > now) {
        if (existing.payment.billInquiryId !== input.billInquiryId) {
          throw new ConflictException(
            'The idempotency key was already used for a different request.',
          );
        }
        const inquiry = await tx.billInquiry.findFirst({
          where: {
            id: input.billInquiryId,
            customerAccountId: actor.id,
          },
        });
        if (
          !inquiry ||
          existing.requestFingerprint !== inquiry.inputFingerprint ||
          !this.matchesInquiryFields(inquiry, input.fields)
        ) {
          throw new ConflictException(
            'The idempotency key was already used for a different request.',
          );
        }
        return {
          payment: existing.payment,
          shouldProcess: false as const,
        };
      }

      if (existing) {
        await tx.paymentIdempotency.delete({ where: { id: existing.id } });
      }

      const inquiry = await tx.billInquiry.findFirst({
        where: {
          id: input.billInquiryId,
          customerAccountId: actor.id,
        },
        include: {
          service: {
            select: {
              status: true,
              biller: { select: { name: true, status: true } },
            },
          },
        },
      });
      if (!inquiry) {
        throw new NotFoundException('Bill inquiry not found.');
      }
      if (inquiry.expiresAt <= now) {
        throw new ConflictException('Bill inquiry has expired.');
      }
      if (!this.matchesInquiryFields(inquiry, input.fields)) {
        throw new BadRequestException(
          'The submitted fields do not match the bill inquiry.',
        );
      }
      if (
        inquiry.service.status !== ServiceStatus.Active ||
        inquiry.service.biller.status !== BillerStatus.Active
      ) {
        throw new ConflictException(
          'The service or biller is no longer active.',
        );
      }

      const adapter = this.adapterFactory.forBiller(inquiry.providerName);
      validateInquiryAmounts(inquiry);
      const payment = await tx.payment.create({
        data: {
          walletId: wallet.wallet_id,
          serviceId: inquiry.serviceId,
          idempotencyKey: input.idempotencyKey,
          billInquiryId: inquiry.id,
          billAmount: inquiry.billAmount,
          serviceFee: inquiry.serviceFee,
          totalAmount: inquiry.totalAmount,
          agentCommission: new Prisma.Decimal('0.00'),
          status: PaymentStatus.Initiated,
          billerReference: inquiry.billerReference,
        },
      });
      await tx.paymentStatusHistory.create({
        data: {
          paymentId: payment.id,
          oldStatus: null,
          newStatus: PaymentStatus.Initiated,
        },
      });

      await this.walletService.holdFunds(
        tx,
        payment.id,
        wallet.wallet_id,
        inquiry.totalAmount,
      );
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: PaymentStatus.FundsHeld },
      });
      await tx.paymentStatusHistory.create({
        data: {
          paymentId: payment.id,
          oldStatus: PaymentStatus.Initiated,
          newStatus: PaymentStatus.FundsHeld,
        },
      });
      await tx.paymentIdempotency.create({
        data: {
          customerAccountId: actor.id,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint: inquiry.inputFingerprint,
          paymentId: payment.id,
          expiresAt: new Date(now.getTime() + PAYMENT_IDEMPOTENCY_WINDOW_MS),
          createdAt: now,
        },
      });

      return {
        payment: {
          ...payment,
          status: PaymentStatus.FundsHeld,
          walletId: wallet.wallet_id,
          billInquiryId: inquiry.id,
          totalAmount: inquiry.totalAmount,
        },
        adapter,
        fields: input.fields,
        shouldProcess: true as const,
      };
    });

    if (!prepared.shouldProcess) {
      return serializePayment(prepared.payment);
    }

    let result: BillerPaymentResult;
    try {
      result = await prepared.adapter.pay({
        fields: prepared.fields,
        reference: `PAY-${prepared.payment.id}`,
        amount: prepared.payment.billAmount.toFixed(2),
      });
    } catch {
      await this.updatePaymentOutcome(
        prepared.payment.id,
        prepared.payment.walletId,
        prepared.payment.totalAmount,
        PaymentStatus.Unknown,
      );
      throw new ServiceUnavailableException(
        'The payment outcome is unknown; funds remain held.',
      );
    }

    const outcomeStatus = getPaymentOutcomeStatus(result);
    const payment = await this.updatePaymentOutcome(
      prepared.payment.id,
      prepared.payment.walletId,
      prepared.payment.totalAmount,
      outcomeStatus,
      result.billerReference,
    );
    return serializePayment(payment);
  }

  async listPayments(
    actor: AuthenticatedAccount,
    pagination: PaymentPaginationInput,
  ) {
    ensureCustomer(actor);
    const where = {
      wallet: { is: { accountId: actor.id } },
    };
    const skip = (pagination.page - 1) * pagination.limit;

    const [payments, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pagination.limit,
        select: PAYMENT_SELECT,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return {
      items: payments.map(serializePayment),
      page: pagination.page,
      limit: pagination.limit,
      total,
    };
  }

  async getPayment(actor: AuthenticatedAccount, paymentId: number) {
    ensureCustomer(actor);
    const payment = await this.findOwnedPayment(actor.id, paymentId);
    return serializePayment(payment);
  }

  async getPaymentReceipt(actor: AuthenticatedAccount, paymentId: number) {
    ensureCustomer(actor);
    const payment = await this.findOwnedPayment(actor.id, paymentId);
    return serializePayment(payment);
  }

  private async findOwnedPayment(accountId: number, paymentId: number) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        wallet: { is: { accountId } },
      },
      select: PAYMENT_SELECT,
    });

    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }

    return payment;
  }

  private matchesInquiryFields(
    inquiry: {
      serviceId: number;
      inputFingerprint: string;
      fingerprintKeyVersion: number;
    },
    fields: Record<string, string>,
  ): boolean {
    return matchesBillInquiryFingerprint(
      inquiry.serviceId,
      fields,
      inquiry.inputFingerprint,
      inquiry.fingerprintKeyVersion,
      getBillInquiryFingerprintSecret(),
    );
  }

  private async updatePaymentOutcome(
    paymentId: number,
    walletId: number,
    totalAmount: Prisma.Decimal,
    status: PaymentStatus,
    billerReference?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.payment.update({
        where: { id: paymentId },
        data: {
          status,
          ...(billerReference === undefined ? {} : { billerReference }),
        },
        select: PAYMENT_SELECT,
      });
      await tx.paymentStatusHistory.create({
        data: {
          paymentId,
          oldStatus: PaymentStatus.FundsHeld,
          newStatus: status,
        },
      });

      if (status === PaymentStatus.Completed) {
        await this.walletService.captureHeldFunds(
          tx,
          paymentId,
          walletId,
          totalAmount,
        );
      } else if (status === PaymentStatus.Failed) {
        await this.walletService.releaseHeldFunds(
          tx,
          paymentId,
          walletId,
          totalAmount,
        );
      }

      return updated;
    });
  }
}

function validateInquiryAmounts(inquiry: {
  billAmount: Prisma.Decimal;
  serviceFee: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
}): void {
  if (
    !inquiry.billAmount.isFinite() ||
    !inquiry.serviceFee.isFinite() ||
    !inquiry.totalAmount.isFinite() ||
    !inquiry.billAmount.gt(0) ||
    inquiry.serviceFee.isNegative() ||
    inquiry.totalAmount.isNegative() ||
    inquiry.billAmount.gt(MAX_DECIMAL_12_2) ||
    inquiry.serviceFee.gt(MAX_DECIMAL_12_2) ||
    inquiry.totalAmount.gt(MAX_DECIMAL_12_2) ||
    !inquiry.billAmount.add(inquiry.serviceFee).eq(inquiry.totalAmount)
  ) {
    throw new ConflictException(
      'Bill inquiry contains invalid payment amounts.',
    );
  }
}

function getPaymentOutcomeStatus(result: BillerPaymentResult): PaymentStatus {
  switch (result.status) {
    case 'Completed':
      return PaymentStatus.Completed;
    case 'Failed':
      return PaymentStatus.Failed;
    case 'Accepted':
      return PaymentStatus.SentToBiller;
    default:
      return PaymentStatus.Unknown;
  }
}

function serializePayment(payment: {
  id: number;
  serviceId: number;
  billAmount: { toFixed: (decimalPlaces: number) => string };
  serviceFee: { toFixed: (decimalPlaces: number) => string };
  totalAmount: { toFixed: (decimalPlaces: number) => string };
  status: string;
  billerReference: string | null;
  createdAt: Date;
}) {
  return {
    id: payment.id,
    serviceId: payment.serviceId,
    billAmount: payment.billAmount.toFixed(2),
    serviceFee: payment.serviceFee.toFixed(2),
    totalAmount: payment.totalAmount.toFixed(2),
    status: payment.status,
    billerReference: payment.billerReference,
    createdAt: payment.createdAt,
  };
}

function ensureCustomer(actor: AuthenticatedAccount): void {
  if (actor.accountType !== AccountType.Customer) {
    throw new ForbiddenException('Only customers can access payments.');
  }
}
