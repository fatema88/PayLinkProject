import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountType,
  BillerStatus,
  PaymentDispatchState,
  PaymentStatus,
  RefundRequestStatus,
  ServiceStatus,
} from '../../generated/prisma/enums';
import { BillerAdapterFactory } from '../billers/biller-adapter.factory';
import {
  TopUpNetAdapter,
  type BillerPaymentResult,
  type BillerPaymentStatusResult,
} from '../billers/biller-adapters';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  getBillInquiryFingerprintSecret,
  matchesBillInquiryFingerprint,
} from '../bill-inquiries/bill-inquiry-fingerprint';
import { cairoDateString, cairoDayBounds } from '../common/cairo-date';
import { PAYMENT_STATUS_CHANGED_EVENT } from '../events/event-contracts';
import { OutboxService } from '../events/outbox.service';
import { FraudChecksService } from '../fraud/fraud-checks.service';
import { PrismaService } from '../prisma/prisma.service';
import { WalletService } from '../wallet/wallet.service';
import {
  decryptPaymentDispatchRequest,
  encryptPaymentDispatchRequest,
  hashCallbackPayload,
} from './payment-security';
import {
  parseTopUpNetCallback,
  type TopUpNetCallback,
} from './topupnet-callback.dto';
import type {
  CreatePaymentInput,
  CreateRefundRequestInput,
  PaymentPaginationInput,
} from './payments.dto';

const PAYMENT_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
const REFUND_REQUEST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_DECIMAL_12_2 = new Prisma.Decimal('9999999999.99');
const DISPATCH_LEASE_MS = 60_000;
const DISPATCH_LEASE_RENEW_INTERVAL_MS = 15_000;
const STATUS_REQUERY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000];
const MAX_DISPATCH_ATTEMPTS = 3;
const RECOVERY_SWEEP_INTERVAL_MS = 5_000;
const RECOVERY_BATCH_SIZE = 10;
const PAYMENT_SELECT = {
  id: true,
  serviceId: true,
  agentId: true,
  agentCommission: true,
  billAmount: true,
  serviceFee: true,
  totalAmount: true,
  status: true,
  rejectionReason: true,
  billerReference: true,
  createdAt: true,
} as const;
const REFUND_REQUEST_SELECT = {
  id: true,
  paymentId: true,
  amount: true,
  reason: true,
  status: true,
  createdAt: true,
} as const;
const ALLOWED_PAYMENT_TRANSITIONS: Record<
  PaymentStatus,
  readonly PaymentStatus[]
> = {
  [PaymentStatus.Initiated]: [PaymentStatus.FundsHeld, PaymentStatus.Rejected],
  [PaymentStatus.FundsHeld]: [
    PaymentStatus.SentToBiller,
  ],
  [PaymentStatus.SentToBiller]: [
    PaymentStatus.Completed,
    PaymentStatus.Failed,
    PaymentStatus.Unknown,
  ],
  [PaymentStatus.Unknown]: [
    PaymentStatus.SentToBiller,
    PaymentStatus.Completed,
    PaymentStatus.Failed,
  ],
  [PaymentStatus.Completed]: [],
  [PaymentStatus.Failed]: [PaymentStatus.Refunded],
  [PaymentStatus.Rejected]: [],
  [PaymentStatus.Refunded]: [],
};

interface ClaimedPaymentDispatch {
  paymentId: number;
  providerName: string;
  encryptedRequest: string;
  mode: 'submit' | 'status';
  leaseToken: string;
  submissionAttempts: number;
  statusCheckAttempts: number;
  payment: { billAmount: Prisma.Decimal };
}

interface PaymentTransitionResult {
  id: number;
  serviceId: number;
  agentId: number | null;
  agentCommission: Prisma.Decimal;
  billAmount: Prisma.Decimal;
  serviceFee: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  status: PaymentStatus;
  rejectionReason: string | null;
  billerReference: string | null;
  createdAt: Date;
}

class DispatchLeaseLostError extends Error {
  constructor() {
    super('Payment dispatch lease is no longer owned by this worker.');
    this.name = 'DispatchLeaseLostError';
  }
}

@Injectable()
export class PaymentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly fraudChecks = new FraudChecksService();
  private recoveryTimer: NodeJS.Timeout | undefined;
  private recoveryRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterFactory: BillerAdapterFactory,
    private readonly walletService: WalletService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    this.recoveryTimer = setInterval(() => {
      if (this.recoveryRunning) {
        return;
      }
      this.recoveryRunning = true;
      void this.runRecoverySweep()
        .catch((error: unknown) => {
          this.logger.error(
            `Payment recovery sweep failed: ${error instanceof Error ? error.name : 'unknown error'}`,
          );
        })
        .finally(() => {
          this.recoveryRunning = false;
        });
    }, RECOVERY_SWEEP_INTERVAL_MS);
    this.recoveryTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = undefined;
    }
  }

  async createPayment(actor: AuthenticatedAccount, input: CreatePaymentInput) {
    const targetAccountId = resolvePaymentTargetAccount(actor, input);
    const now = new Date();
    const prepared = await this.prisma.$transaction(async (tx) => {
      const walletRows = await tx.$queryRaw<{ wallet_id: number }[]>`
        SELECT "wallet_id"
        FROM "wallet"
        WHERE "account_id" = ${targetAccountId}
        FOR UPDATE
      `;
      const wallet = walletRows[0];
      if (!wallet) {
        throw new NotFoundException('Customer wallet not found.');
      }

      const existing = await tx.paymentIdempotency.findUnique({
        where: {
          customerAccountId_idempotencyKey: {
            customerAccountId: targetAccountId,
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
            customerAccountId: targetAccountId,
            ...(actor.accountType === AccountType.Agent
              ? { requestingAccountId: actor.id }
              : {}),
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
          customerAccountId: targetAccountId,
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

      this.adapterFactory.forBiller(inquiry.providerName);
      validateInquiryAmounts(inquiry);
      const account = await tx.account.findUnique({
        where: { id: targetAccountId },
        select: {
          status: true,
          verificationLevel: true,
          temporarilyBlockedUntil: true,
        },
      });
      if (!account) {
        throw new NotFoundException('Customer account not found.');
      }
      const agent =
        actor.accountType === AccountType.Agent
          ? await tx.agent.findUnique({
              where: { accountId: actor.id },
              select: { id: true },
            })
          : null;
      if (actor.accountType === AccountType.Agent && !agent) {
        throw new ForbiddenException(
          'The authenticated account is not an agent.',
        );
      }
      const limits = await tx.paymentLimit.findUnique({
        where: { verificationLevel: account.verificationLevel },
      });
      if (!limits || !limits.isActive) {
        throw new ServiceUnavailableException(
          'Payment limits are not configured for this account.',
        );
      }

      const dayBounds = cairoDayBounds(cairoDateString(now));
      const [dailyPayments, attemptsInLastMinute, availableLedger] =
        await Promise.all([
          tx.payment.aggregate({
            where: {
              walletId: wallet.wallet_id,
              createdAt: { gte: dayBounds.start, lt: dayBounds.end },
              status: {
                in: [
                  PaymentStatus.Completed,
                  PaymentStatus.FundsHeld,
                  PaymentStatus.SentToBiller,
                  PaymentStatus.Unknown,
                ],
              },
            },
            _sum: { totalAmount: true },
          }),
          tx.payment.count({
            where: {
              walletId: wallet.wallet_id,
              createdAt: { gte: new Date(now.getTime() - 60_000) },
            },
          }),
          tx.ledgerEntry.groupBy({
            by: ['balanceType'],
            where: {
              walletId: wallet.wallet_id,
              balanceType: 'Available',
            },
            _sum: { amount: true },
          }),
        ]);
      const dailyTotal =
        dailyPayments._sum.totalAmount ?? new Prisma.Decimal('0.00');
      const availableBalance =
        availableLedger[0]?._sum.amount ?? new Prisma.Decimal('0.00');
      const fraudResult = this.fraudChecks.evaluate({
        accountStatus: account.status,
        temporarilyBlockedUntil: account.temporarilyBlockedUntil,
        now,
        billAmount: inquiry.billAmount,
        totalAmount: inquiry.totalAmount,
        availableBalance,
        dailyTotal,
        dailyLimit: limits.dailyLimit,
        minimumPayment: limits.minPayment,
        maximumPayment: limits.maxPayment,
        attemptsInLastMinute,
      });
      if (fraudResult) {
        if (fraudResult.blockUntil) {
          await tx.account.update({
            where: { id: targetAccountId },
            data: { temporarilyBlockedUntil: fraudResult.blockUntil },
          });
          await tx.auditRecord.create({
            data: {
              actorAccountId: actor.id,
              action: 'payment.velocity_blocked',
              entityType: 'Account',
              entityId: targetAccountId,
              reason: fraudResult.reason,
              details: {
                attemptsInLastMinute,
                blockedUntil: fraudResult.blockUntil.toISOString(),
              },
              createdAt: now,
            },
          });
        }
        return this.createRejectedAttempt(
          tx,
          targetAccountId,
          wallet.wallet_id,
          inquiry,
          input.idempotencyKey,
          fraudResult.reason,
          now,
          agent?.id,
        );
      }

      const payment = await tx.payment.create({
        data: {
          walletId: wallet.wallet_id,
          serviceId: inquiry.serviceId,
          ...(agent ? { agentId: agent.id } : {}),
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
          changedAt: now,
        },
      });

      await this.walletService.holdFunds(
        tx,
        payment.id,
        wallet.wallet_id,
        inquiry.totalAmount,
      );
      await this.transitionPaymentInTransaction(
        tx,
        payment.id,
        PaymentStatus.FundsHeld,
        undefined,
        now,
      );
      await tx.paymentIdempotency.create({
        data: {
          customerAccountId: targetAccountId,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint: inquiry.inputFingerprint,
          paymentId: payment.id,
          expiresAt: new Date(now.getTime() + PAYMENT_IDEMPOTENCY_WINDOW_MS),
          createdAt: now,
        },
      });
      await tx.paymentDispatch.create({
        data: {
          paymentId: payment.id,
          providerName: inquiry.providerName,
          encryptedRequest: encryptPaymentDispatchRequest(
            input.fields,
            payment.id,
            inquiry.providerName,
          ),
          state: PaymentDispatchState.Pending,
          nextAttemptAt: now,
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
        shouldProcess: true as const,
      };
    });

    if (!prepared.shouldProcess) {
      return serializePayment(prepared.payment);
    }

    const result = await this.processPaymentDispatch(prepared.payment.id);
    if (result.outcome === 'unknown') {
      throw new ServiceUnavailableException(
        'The payment outcome is unknown; funds remain held.',
      );
    }
    return serializePayment(result.payment);
  }

  private async createRejectedAttempt(
    tx: Prisma.TransactionClient,
    accountId: number,
    walletId: number,
    inquiry: {
      id: number;
      serviceId: number;
      billAmount: Prisma.Decimal;
      serviceFee: Prisma.Decimal;
      totalAmount: Prisma.Decimal;
      billerReference: string | null;
      inputFingerprint: string;
    },
    idempotencyKey: string,
    rejectionReason: string,
    now: Date,
    agentId?: number,
  ) {
    const payment = await tx.payment.create({
      data: {
        walletId,
        serviceId: inquiry.serviceId,
        ...(agentId === undefined ? {} : { agentId }),
        idempotencyKey,
        billInquiryId: inquiry.id,
        billAmount: inquiry.billAmount,
        serviceFee: inquiry.serviceFee,
        totalAmount: inquiry.totalAmount,
        agentCommission: new Prisma.Decimal('0.00'),
        status: PaymentStatus.Initiated,
        billerReference: inquiry.billerReference,
        rejectionReason,
      },
    });
    await tx.paymentStatusHistory.create({
      data: {
        paymentId: payment.id,
        oldStatus: null,
        newStatus: PaymentStatus.Initiated,
        changedAt: now,
      },
    });
    const rejected = await this.transitionPaymentInTransaction(
      tx,
      payment.id,
      PaymentStatus.Rejected,
      undefined,
      now,
    );
    await tx.paymentIdempotency.create({
      data: {
        customerAccountId: accountId,
        idempotencyKey,
        requestFingerprint: inquiry.inputFingerprint,
        paymentId: payment.id,
        expiresAt: new Date(now.getTime() + PAYMENT_IDEMPOTENCY_WINDOW_MS),
        createdAt: now,
      },
    });
    return { payment: rejected, shouldProcess: false as const };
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

  async createRefundRequest(
    actor: AuthenticatedAccount | null,
    paymentId: number,
    input: CreateRefundRequestInput,
  ) {
    ensureRefundCustomer(actor);

    try {
      const refundRequest = await this.prisma.$transaction(async (tx) => {
        const lockedPayment = await tx.$queryRaw<
          { payment_id: number }[]
        >`SELECT "payment_id" FROM "payment" WHERE "payment_id" = ${paymentId} FOR UPDATE`;
        if (lockedPayment.length === 0) {
          throw new NotFoundException('Payment not found.');
        }

        const payment = await tx.payment.findFirst({
          where: {
            id: paymentId,
            wallet: { is: { accountId: actor.id } },
          },
          select: {
            id: true,
            status: true,
            createdAt: true,
            totalAmount: true,
          },
        });
        if (!payment) {
          throw new NotFoundException('Payment not found.');
        }
        if (payment.status !== PaymentStatus.Completed) {
          throw new ConflictException(
            'Refund requests are only available for completed payments.',
          );
        }

        const now = new Date();
        const cutoff = now.getTime() - REFUND_REQUEST_WINDOW_MS;
        const paymentCreatedAt = payment.createdAt.getTime();
        if (paymentCreatedAt < cutoff || paymentCreatedAt > now.getTime()) {
          throw new ConflictException(
            'Refund requests are only available within 30 days of payment.',
          );
        }

        const existing = await tx.refundRequest.findUnique({
          where: { paymentId },
          select: { id: true },
        });
        if (existing) {
          throw new ConflictException(
            'A refund request already exists for this payment.',
          );
        }

        return tx.refundRequest.create({
          data: {
            paymentId: payment.id,
            amount: payment.totalAmount,
            reason: input.reason,
            status: RefundRequestStatus.Pending,
          },
          select: REFUND_REQUEST_SELECT,
        });
      });

      return serializeRefundRequest(refundRequest);
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException(
          'A refund request already exists for this payment.',
        );
      }
      throw error;
    }
  }

  async listRefundRequests(
    actor: AuthenticatedAccount | null,
    paymentId: number,
  ) {
    ensureRefundCustomer(actor);
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        wallet: { is: { accountId: actor.id } },
      },
      select: { id: true },
    });
    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }

    const refundRequests = await this.prisma.refundRequest.findMany({
      where: { paymentId: payment.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: REFUND_REQUEST_SELECT,
    });
    return refundRequests.map(serializeRefundRequest);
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

  async runRecoverySweep(): Promise<void> {
    for (let index = 0; index < RECOVERY_BATCH_SIZE; index += 1) {
      const claim = await this.claimDueDispatch();
      if (!claim) {
        return;
      }
      await this.processClaimedDispatch(claim);
    }
  }

  private async processPaymentDispatch(paymentId: number) {
    const claim = await this.claimDueDispatch(paymentId);
    const payment = claim
      ? await this.processClaimedDispatch(claim)
      : await this.getPaymentForResponse(paymentId);
    return {
      payment,
      outcome: paymentOutcomeName(payment.status),
    };
  }

  private async claimDueDispatch(
    preferredPaymentId?: number,
  ): Promise<ClaimedPaymentDispatch | null> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const candidate = preferredPaymentId
        ? await tx.paymentDispatch.findUnique({
            where: { paymentId: preferredPaymentId },
          })
        : await tx.paymentDispatch.findFirst({
            where: {
              OR: [
                {
                  state: PaymentDispatchState.Pending,
                  nextAttemptAt: { lte: now },
                },
                {
                  state: PaymentDispatchState.AwaitingStatus,
                  nextAttemptAt: { lte: now },
                },
                {
                  state: {
                    in: [
                      PaymentDispatchState.Dispatching,
                      PaymentDispatchState.CheckingStatus,
                    ],
                  },
                  leaseExpiresAt: { lte: now },
                },
              ],
            },
            orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
          });
      if (!candidate) {
        return null;
      }

      const payment = await this.lockPaymentRecord(tx, candidate.paymentId);
      if (!payment) {
        return null;
      }
      const dispatch = await tx.paymentDispatch.findUnique({
        where: { paymentId: candidate.paymentId },
      });
      if (!dispatch || !isDispatchDue(dispatch, now)) {
        return null;
      }
      if (isTerminalPaymentStatus(payment.status)) {
        await tx.paymentDispatch.update({
          where: { paymentId: payment.id },
          data: {
            state: dispatchStateForPayment(payment.status),
            leaseExpiresAt: null,
            leaseToken: null,
          },
        });
        return null;
      }

      const mode =
        dispatch.state === PaymentDispatchState.Pending ? 'submit' : 'status';
      const leaseToken = randomUUID();
      const claimState =
        mode === 'submit'
          ? PaymentDispatchState.Dispatching
          : PaymentDispatchState.CheckingStatus;
      const claimed = await tx.$executeRaw`
        UPDATE "payment_dispatch"
        SET "state" = ${claimState}::"PaymentDispatchState",
            "lease_token" = ${leaseToken}::UUID,
            "lease_expires_at" = clock_timestamp() +
              (${DISPATCH_LEASE_MS} * INTERVAL '1 millisecond'),
            "submission_attempts" = "submission_attempts" +
              ${mode === 'submit' ? 1 : 0},
            "updated_at" = clock_timestamp()
        WHERE "payment_id" = ${payment.id}
          AND "state" = ${dispatch.state}::"PaymentDispatchState"
          AND "lease_token" IS NOT DISTINCT FROM ${dispatch.leaseToken}::UUID
          AND (
            ("state" = 'Pending' AND "next_attempt_at" <= clock_timestamp())
            OR ("state" = 'AwaitingStatus' AND "next_attempt_at" <= clock_timestamp())
            OR (
              "state" IN ('Dispatching', 'CheckingStatus')
              AND "lease_expires_at" <= clock_timestamp()
            )
          )
      `;
      if (claimed !== 1) {
        return null;
      }

      if (mode === 'submit') {
        const providerReference =
          dispatch.providerName === 'TopUpNet'
            ? TopUpNetAdapter.providerPaymentReference(payment.id)
            : undefined;
        await this.transitionPaymentInTransaction(
          tx,
          payment.id,
          PaymentStatus.SentToBiller,
          providerReference,
          now,
        );
      }
      const updatedDispatch = await tx.paymentDispatch.findUnique({
        where: { paymentId: payment.id },
      });
      if (!updatedDispatch) {
        throw new NotFoundException('Payment dispatch not found.');
      }
      return {
        paymentId: payment.id,
        providerName: dispatch.providerName,
        encryptedRequest: dispatch.encryptedRequest,
        mode,
        leaseToken,
        submissionAttempts: updatedDispatch.submissionAttempts,
        statusCheckAttempts: updatedDispatch.statusCheckAttempts,
        payment: { billAmount: payment.billAmount },
      };
    });
  }

  private async processClaimedDispatch(claim: ClaimedPaymentDispatch) {
    const adapter = this.adapterFactory.forBiller(claim.providerName);
    try {
      return await this.withDispatchLease(claim, async (signal) => {
        if (claim.mode === 'status') {
          let result: BillerPaymentStatusResult;
          try {
            result = await adapter.getPaymentStatus({
              reference: `PAY-${claim.paymentId}`,
              signal,
            });
          } catch (error) {
            if (signal.aborted) {
              throw error;
            }
            result = { status: 'Indeterminate' };
          }
          if (signal.aborted) {
            throw new DispatchLeaseLostError();
          }
          return this.applyStatusQueryResult(
            claim,
            result,
            adapter.supportsIdempotentSubmission,
          );
        }

        let result: BillerPaymentResult;
        try {
          const fields = decryptPaymentDispatchRequest(
            claim.encryptedRequest,
            claim.paymentId,
            claim.providerName,
          );
          result = await adapter.pay({
            fields,
            reference: `PAY-${claim.paymentId}`,
            amount: claim.payment.billAmount.toFixed(2),
            signal,
          });
        } catch (error) {
          if (signal.aborted) {
            throw error;
          }
          return this.applySubmissionError(claim, error);
        }
        if (signal.aborted) {
          throw new DispatchLeaseLostError();
        }
        return this.applySubmissionResult(claim, result);
      });
    } catch (error) {
      if (error instanceof DispatchLeaseLostError) {
        return this.getPaymentForResponse(claim.paymentId);
      }
      throw error;
    }
  }

  private async withDispatchLease<T>(
    claim: ClaimedPaymentDispatch,
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    let leaseLost = false;
    let renewalRunning = false;
    const loseLease = () => {
      leaseLost = true;
      if (!controller.signal.aborted) {
        controller.abort();
      }
    };
    const renewLease = async () => {
      if (leaseLost) {
        return;
      }
      const expectedState =
        claim.mode === 'submit'
          ? PaymentDispatchState.Dispatching
          : PaymentDispatchState.CheckingStatus;
      const renewed = await this.prisma.$executeRaw`
        UPDATE "payment_dispatch"
        SET "lease_expires_at" = clock_timestamp() +
              (${DISPATCH_LEASE_MS} * INTERVAL '1 millisecond'),
            "updated_at" = clock_timestamp()
        WHERE "payment_id" = ${claim.paymentId}
          AND "state" = ${expectedState}::"PaymentDispatchState"
          AND "lease_token" = ${claim.leaseToken}::UUID
          AND "lease_expires_at" > clock_timestamp()
      `;
      if (renewed !== 1) {
        loseLease();
      }
    };

    try {
      await renewLease();
      if (leaseLost) {
        throw new DispatchLeaseLostError();
      }
    } catch (error) {
      if (error instanceof DispatchLeaseLostError) {
        throw error;
      }
      this.logger.error(
        `Payment dispatch lease renewal failed: ${errorName(error)}`,
      );
      loseLease();
      throw new DispatchLeaseLostError();
    }

    const timer = setInterval(() => {
      if (renewalRunning || leaseLost) {
        return;
      }
      renewalRunning = true;
      void renewLease()
        .catch((error: unknown) => {
          this.logger.error(
            `Payment dispatch lease renewal failed: ${errorName(error)}`,
          );
          loseLease();
        })
        .finally(() => {
          renewalRunning = false;
        });
    }, DISPATCH_LEASE_RENEW_INTERVAL_MS);
    timer.unref();

    try {
      const result = await operation(controller.signal);
      if (leaseLost) {
        throw new DispatchLeaseLostError();
      }
      return result;
    } catch (error) {
      if (leaseLost) {
        throw new DispatchLeaseLostError();
      }
      throw error;
    } finally {
      clearInterval(timer);
    }
  }

  private async applySubmissionResult(
    claim: ClaimedPaymentDispatch,
    result: BillerPaymentResult,
  ) {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const current = await this.lockPaymentRecord(tx, claim.paymentId);
      if (!current) {
        throw new NotFoundException('Payment not found.');
      }
      await this.assertDispatchLease(tx, claim);
      const status = getPaymentOutcomeStatus(result);
      const payment = await this.transitionPaymentInTransaction(
        tx,
        claim.paymentId,
        status,
        result.billerReference,
        now,
        true,
      );
      const state = dispatchStateForPayment(payment.status);
      await this.finishClaimedDispatch(
        tx,
        claim,
        state === PaymentDispatchState.Completed ||
          state === PaymentDispatchState.Failed
          ? { state, lastError: null }
          : {
              state: PaymentDispatchState.AwaitingStatus,
              nextAttemptDelayMs: STATUS_REQUERY_DELAYS_MS[0]!,
              statusCheckAttempts: 0,
              lastError: null,
            },
      );
      return payment;
    });
  }

  private async applySubmissionError(
    claim: ClaimedPaymentDispatch,
    error: unknown,
  ) {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const current = await this.lockPaymentRecord(tx, claim.paymentId);
      if (!current) {
        throw new NotFoundException('Payment not found.');
      }
      await this.assertDispatchLease(tx, claim);
      const payment = await this.transitionPaymentInTransaction(
        tx,
        claim.paymentId,
        PaymentStatus.Unknown,
        undefined,
        now,
        true,
      );
      const state = dispatchStateForPayment(payment.status);
      await this.finishClaimedDispatch(
        tx,
        claim,
        state === PaymentDispatchState.Completed ||
          state === PaymentDispatchState.Failed
          ? { state }
          : {
              state: PaymentDispatchState.AwaitingStatus,
              nextAttemptDelayMs: STATUS_REQUERY_DELAYS_MS[0]!,
              statusCheckAttempts: 0,
              lastError: errorName(error),
            },
      );
      return payment;
    });
  }

  private async applyStatusQueryResult(
    claim: ClaimedPaymentDispatch,
    result: BillerPaymentStatusResult,
    replayIsSafe: boolean,
  ) {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const current = await this.lockPaymentRecord(tx, claim.paymentId);
      if (!current) {
        throw new NotFoundException('Payment not found.');
      }
      const dispatch = await this.assertDispatchLease(tx, claim);
      if (isTerminalPaymentStatus(current.status)) {
        await this.finishClaimedDispatch(tx, claim, {
          state: dispatchStateForPayment(current.status),
        });
        return current;
      }

      if (result.status === 'Completed' || result.status === 'Failed') {
        const status =
          result.status === 'Completed'
            ? PaymentStatus.Completed
            : PaymentStatus.Failed;
        const payment = await this.transitionPaymentInTransaction(
          tx,
          claim.paymentId,
          status,
          result.billerReference,
          now,
        );
        await this.finishClaimedDispatch(tx, claim, {
          state: dispatchStateForPayment(status),
          lastError: null,
        });
        return payment;
      }

      if (
        result.status === 'Pending' &&
        (current.status === PaymentStatus.FundsHeld ||
          current.status === PaymentStatus.Unknown)
      ) {
        await this.transitionPaymentInTransaction(
          tx,
          claim.paymentId,
          PaymentStatus.SentToBiller,
          result.billerReference,
          now,
        );
      } else if (
        (result.status === 'NotFound' || result.status === 'Indeterminate') &&
        (current.status === PaymentStatus.FundsHeld ||
          current.status === PaymentStatus.SentToBiller)
      ) {
        await this.transitionPaymentInTransaction(
          tx,
          claim.paymentId,
          PaymentStatus.Unknown,
          undefined,
          now,
        );
      }

      if (
        result.status === 'NotFound' &&
        replayIsSafe &&
        dispatch.encryptedRequest.length > 0 &&
        dispatch.submissionAttempts < MAX_DISPATCH_ATTEMPTS
      ) {
        await this.finishClaimedDispatch(tx, claim, {
          state: PaymentDispatchState.Pending,
          nextAttemptDelayMs: 0,
          statusCheckAttempts: 0,
          lastError: null,
        });
        return this.getLockedPaymentForResponse(tx, claim.paymentId);
      }

      const nextChecks = dispatch.statusCheckAttempts + 1;
      if (nextChecks >= STATUS_REQUERY_DELAYS_MS.length) {
        const payment = await this.transitionPaymentInTransaction(
          tx,
          claim.paymentId,
          PaymentStatus.Unknown,
          undefined,
          now,
          true,
        );
        await this.finishClaimedDispatch(tx, claim, {
          state: PaymentDispatchState.Exhausted,
          statusCheckAttempts: nextChecks,
          lastError:
            result.status === 'Pending' ? 'StatusStillPending' : result.status,
        });
        return payment;
      }

      const delayMs = STATUS_REQUERY_DELAYS_MS[nextChecks]!;
      await this.finishClaimedDispatch(tx, claim, {
        state: PaymentDispatchState.AwaitingStatus,
        statusCheckAttempts: nextChecks,
        nextAttemptDelayMs: delayMs,
        lastError:
          result.status === 'Indeterminate' ? 'StatusIndeterminate' : null,
      });
      return this.getLockedPaymentForResponse(tx, claim.paymentId);
    });
  }

  private async assertDispatchLease(
    tx: Prisma.TransactionClient,
    claim: ClaimedPaymentDispatch,
  ) {
    const dispatch = await tx.paymentDispatch.findUnique({
      where: { paymentId: claim.paymentId },
    });
    const expectedState =
      claim.mode === 'submit'
        ? PaymentDispatchState.Dispatching
        : PaymentDispatchState.CheckingStatus;
    if (
      !dispatch ||
      dispatch.leaseToken !== claim.leaseToken ||
      dispatch.state !== expectedState ||
      !dispatch.leaseExpiresAt ||
      dispatch.leaseExpiresAt <= new Date()
    ) {
      throw new DispatchLeaseLostError();
    }
    return dispatch;
  }

  private async finishClaimedDispatch(
    tx: Prisma.TransactionClient,
    claim: ClaimedPaymentDispatch,
    data: {
      state: PaymentDispatchState;
      statusCheckAttempts?: number;
      nextAttemptDelayMs?: number;
      lastError?: string | null;
    },
  ): Promise<void> {
    const expectedState =
      claim.mode === 'submit'
        ? PaymentDispatchState.Dispatching
        : PaymentDispatchState.CheckingStatus;
    const updated = await tx.$executeRaw`
      UPDATE "payment_dispatch"
      SET "state" = ${data.state}::"PaymentDispatchState",
          "status_check_attempts" = COALESCE(
            ${data.statusCheckAttempts ?? null}::INTEGER,
            "status_check_attempts"
          ),
          "next_attempt_at" = CASE
            WHEN ${data.nextAttemptDelayMs ?? null}::INTEGER IS NULL
              THEN "next_attempt_at"
            ELSE clock_timestamp() +
              (${data.nextAttemptDelayMs ?? 0} * INTERVAL '1 millisecond')
          END,
          "lease_expires_at" = NULL,
          "lease_token" = NULL,
          "last_error" = ${data.lastError ?? null}::VARCHAR,
          "updated_at" = clock_timestamp()
      WHERE "payment_id" = ${claim.paymentId}
        AND "state" = ${expectedState}::"PaymentDispatchState"
        AND "lease_token" = ${claim.leaseToken}::UUID
        AND "lease_expires_at" > clock_timestamp()
    `;
    if (updated !== 1) {
      throw new DispatchLeaseLostError();
    }
  }

  private async getPaymentForResponse(paymentId: number) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: PAYMENT_SELECT,
    });
    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }
    return payment;
  }

  private async getLockedPaymentForResponse(
    tx: Prisma.TransactionClient,
    paymentId: number,
  ) {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: PAYMENT_SELECT,
    });
    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }
    return payment;
  }

  async resolveUnknownFromSettlement(
    tx: Prisma.TransactionClient,
    paymentId: number,
    outcome: 'paid' | 'failed',
    actorAccountId?: number,
  ): Promise<PaymentStatus> {
    const payment = await this.lockPaymentRecord(tx, paymentId);
    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }
    if (payment.status !== PaymentStatus.Unknown) {
      return payment.status;
    }

    const status =
      outcome === 'paid' ? PaymentStatus.Completed : PaymentStatus.Failed;
    const updated = await this.transitionPaymentInTransaction(
      tx,
      paymentId,
      status,
      payment.billerReference ?? undefined,
      new Date(),
      false,
      actorAccountId,
    );

    const dispatch = await tx.paymentDispatch.findUnique({
      where: { paymentId },
    });
    if (dispatch) {
      await tx.paymentDispatch.update({
        where: { paymentId },
        data: {
          state:
            outcome === 'paid'
              ? PaymentDispatchState.Completed
              : PaymentDispatchState.Exhausted,
          leaseToken: null,
          leaseExpiresAt: null,
          nextAttemptAt: new Date(),
        },
      });
    }
    return updated.status;
  }

  async processTopUpNetCallback(
    input: unknown,
    rawBody: Buffer,
  ): Promise<{ received: true; duplicate: boolean; outcome: string }> {
    const callback = parseTopUpNetCallback(input);
    const payloadHash = hashCallbackPayload(rawBody);

    try {
      const result = await this.prisma.$transaction((tx) =>
        this.applyTopUpNetCallback(tx, callback, payloadHash),
      );
      return {
        received: true,
        duplicate: result.duplicate,
        outcome: result.outcome,
      };
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        const existing = await this.prisma.billerCallback.findUnique({
          where: { externalEventId: callback.eventId },
          select: { payloadHash: true, processingOutcome: true },
        });
        if (
          existing &&
          (existing.payloadHash === null ||
            existing.payloadHash === payloadHash)
        ) {
          return {
            received: true,
            duplicate: true,
            outcome: existing.processingOutcome,
          };
        }
        if (existing) {
          throw new ConflictException(
            'Callback event ID was reused with different content.',
          );
        }
      }
      throw error;
    }
  }

  private async applyTopUpNetCallback(
    tx: Prisma.TransactionClient,
    callback: TopUpNetCallback,
    payloadHash: string,
  ): Promise<{ duplicate: boolean; outcome: string }> {
    const existing = await tx.billerCallback.findUnique({
      where: { externalEventId: callback.eventId },
      select: { payloadHash: true, processingOutcome: true },
    });
    if (existing) {
      if (existing.payloadHash && existing.payloadHash !== payloadHash) {
        throw new ConflictException(
          'Callback event ID was reused with different content.',
        );
      }
      return { duplicate: true, outcome: existing.processingOutcome };
    }

    const paymentId = TopUpNetAdapter.paymentIdFromCallbackReference(
      callback.reference,
    );
    if (paymentId === null) {
      await this.createCallbackReceipt(
        tx,
        callback,
        payloadHash,
        null,
        'Rejected',
      );
      return { duplicate: false, outcome: 'rejected' };
    }

    const payment = await this.lockPaymentRecord(tx, paymentId);
    if (!payment) {
      await this.createCallbackReceipt(
        tx,
        callback,
        payloadHash,
        null,
        'UnknownReference',
      );
      return { duplicate: false, outcome: 'unknown_reference' };
    }

    const dispatch = await tx.paymentDispatch.findUnique({
      where: { paymentId },
    });
    if (
      payment.service.biller.name !== 'TopUpNet' ||
      !dispatch ||
      dispatch.providerName !== 'TopUpNet' ||
      (payment.billerReference !== null &&
        payment.billerReference !== callback.reference &&
        dispatch.encryptedRequest.length > 0)
    ) {
      await this.createCallbackReceipt(
        tx,
        callback,
        payloadHash,
        null,
        'Rejected',
      );
      return { duplicate: false, outcome: 'rejected' };
    }

    if (isTerminalPaymentStatus(payment.status)) {
      await this.createCallbackReceipt(
        tx,
        callback,
        payloadHash,
        paymentId,
        'IgnoredTerminal',
      );
      return { duplicate: false, outcome: 'ignored_terminal' };
    }
    if (
      payment.status !== PaymentStatus.FundsHeld &&
      payment.status !== PaymentStatus.SentToBiller &&
      payment.status !== PaymentStatus.Unknown
    ) {
      await this.createCallbackReceipt(
        tx,
        callback,
        payloadHash,
        paymentId,
        'Rejected',
      );
      return { duplicate: false, outcome: 'rejected' };
    }

    if (callback.status === 'pending') {
      if (
        payment.status === PaymentStatus.FundsHeld ||
        payment.status === PaymentStatus.Unknown
      ) {
        await this.transitionPaymentInTransaction(
          tx,
          paymentId,
          PaymentStatus.SentToBiller,
        );
      }
      await this.createCallbackReceipt(
        tx,
        callback,
        payloadHash,
        paymentId,
        'Pending',
      );
      if (
        dispatch.state !== PaymentDispatchState.Dispatching &&
        dispatch.state !== PaymentDispatchState.CheckingStatus &&
        dispatch.state !== PaymentDispatchState.Exhausted
      ) {
        const now = new Date();
        await tx.paymentDispatch.update({
          where: { paymentId },
          data: {
            state: PaymentDispatchState.AwaitingStatus,
            leaseExpiresAt: null,
            leaseToken: null,
            ...(dispatch.nextAttemptAt <= now
              ? {
                  nextAttemptAt: new Date(
                    now.getTime() + STATUS_REQUERY_DELAYS_MS[0]!,
                  ),
                }
              : {}),
          },
        });
      }
      return { duplicate: false, outcome: 'pending' };
    }

    const status =
      callback.status === 'success'
        ? PaymentStatus.Completed
        : PaymentStatus.Failed;
    await this.transitionPaymentInTransaction(tx, paymentId, status);
    await tx.paymentDispatch.update({
      where: { paymentId },
      data: {
        state: dispatchStateForPayment(status),
        leaseExpiresAt: null,
        leaseToken: null,
        lastError: null,
      },
    });
    await this.createCallbackReceipt(
      tx,
      callback,
      payloadHash,
      paymentId,
      'Applied',
    );
    return { duplicate: false, outcome: 'applied' };
  }

  private async createCallbackReceipt(
    tx: Prisma.TransactionClient,
    callback: TopUpNetCallback,
    payloadHash: string,
    paymentId: number | null,
    processingOutcome: string,
  ): Promise<void> {
    await tx.billerCallback.create({
      data: {
        paymentId,
        externalEventId: callback.eventId,
        providerReference: callback.reference,
        callbackStatus: callback.status,
        processingOutcome,
        payloadHash,
      },
    });
  }

  private async lockPaymentRecord(
    tx: Prisma.TransactionClient,
    paymentId: number,
  ) {
    const locked = await tx.$queryRaw<{ payment_id: number }[]>`
      SELECT "payment_id" FROM "payment"
      WHERE "payment_id" = ${paymentId}
      FOR UPDATE
    `;
    if (locked.length === 0) {
      return null;
    }
    return tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        ...PAYMENT_SELECT,
        walletId: true,
        totalAmount: true,
        wallet: { select: { accountId: true, currency: true } },
        agent: {
          select: {
            account: {
              select: { id: true, wallet: { select: { id: true } } },
            },
          },
        },
        service: { select: { biller: { select: { name: true } } } },
      },
    });
  }

  private async transitionPaymentInTransaction(
    tx: Prisma.TransactionClient,
    paymentId: number,
    status: PaymentStatus,
    billerReference?: string,
    now = new Date(),
    ignoreTerminal = false,
    actorAccountId?: number,
  ): Promise<PaymentTransitionResult> {
    const current = await this.lockPaymentRecord(tx, paymentId);
    if (!current) {
      throw new NotFoundException('Payment not found.');
    }
    if (current.status === status) {
      if (
        billerReference !== undefined &&
        current.billerReference !== billerReference
      ) {
        return tx.payment.update({
          where: { id: paymentId },
          data: { billerReference },
          select: PAYMENT_SELECT,
        });
      }
      return current;
    }
    if (ignoreTerminal && isTerminalPaymentStatus(current.status)) {
      return current;
    }
    if (!ALLOWED_PAYMENT_TRANSITIONS[current.status].includes(status)) {
      throw new ConflictException(
        `Payment cannot transition from ${current.status} to ${status}.`,
      );
    }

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
        oldStatus: current.status,
        newStatus: status,
        changedAt: now,
      },
    });
    await this.outbox.record(tx, {
      eventType: PAYMENT_STATUS_CHANGED_EVENT,
      aggregateType: 'Payment',
      aggregateId: String(paymentId),
      deduplicationKey: `payment-status:${paymentId}:${randomUUID()}`,
      payload: {
        paymentId,
        oldStatus: current.status,
        newStatus: status,
      },
      occurredAt: now,
    });

    if (status === PaymentStatus.Completed) {
      await this.walletService.captureHeldFunds(
        tx,
        paymentId,
        current.walletId,
        current.totalAmount,
      );
      if (current.agentId && current.agent?.account.wallet) {
        const commission = current.serviceFee
          .mul('0.40')
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        if (commission.gt(0)) {
          await this.walletService.creditAgentCommission(
            tx,
            paymentId,
            current.agent.account.wallet.id,
            current.agent.account.id,
            commission,
          );
        }
        await tx.payment.update({
          where: { id: paymentId },
          data: { agentCommission: commission },
        });
      }
    } else if (status === PaymentStatus.Failed) {
      await this.walletService.releaseHeldFunds(
        tx,
        paymentId,
        current.walletId,
        current.totalAmount,
      );
    }

    if (
      status === PaymentStatus.FundsHeld ||
      status === PaymentStatus.Completed ||
      status === PaymentStatus.Failed
    ) {
      const movement = {
        [PaymentStatus.FundsHeld]: {
          action: 'payment.funds_held',
          reason: 'payment_authorized',
        },
        [PaymentStatus.Completed]: {
          action: 'payment.funds_captured',
          reason: 'biller_payment_completed',
        },
        [PaymentStatus.Failed]: {
          action: 'payment.funds_released',
          reason: 'biller_payment_failed',
        },
      }[status];
      await tx.auditRecord.create({
        data: {
          actorAccountId: actorAccountId ?? current.wallet.accountId,
          action: movement.action,
          entityType: 'Payment',
          entityId: paymentId,
          reason: movement.reason,
          details: {
            oldStatus: current.status,
            newStatus: status,
            amount: current.totalAmount.toFixed(2),
            currency: current.wallet.currency,
          },
          createdAt: now,
        },
      });
    }

    if (status === PaymentStatus.Failed) {
      return this.transitionPaymentInTransaction(
        tx,
        paymentId,
        PaymentStatus.Refunded,
        billerReference,
        now,
        ignoreTerminal,
        actorAccountId,
      );
    }

    return updated;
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

function isTerminalPaymentStatus(status: PaymentStatus): boolean {
  return (
    status === PaymentStatus.Completed ||
    status === PaymentStatus.Rejected ||
    status === PaymentStatus.Refunded
  );
}

function dispatchStateForPayment(status: PaymentStatus): PaymentDispatchState {
  if (status === PaymentStatus.Completed) {
    return PaymentDispatchState.Completed;
  }
  if (status === PaymentStatus.Failed || status === PaymentStatus.Rejected) {
    return PaymentDispatchState.Failed;
  }
  if (status === PaymentStatus.Refunded) {
    return PaymentDispatchState.Exhausted;
  }
  return PaymentDispatchState.AwaitingStatus;
}

function isDispatchDue(
  dispatch: {
    state: PaymentDispatchState;
    nextAttemptAt: Date;
    leaseExpiresAt: Date | null;
  },
  now: Date,
): boolean {
  if (
    dispatch.state === PaymentDispatchState.Pending ||
    dispatch.state === PaymentDispatchState.AwaitingStatus
  ) {
    return dispatch.nextAttemptAt <= now;
  }
  return (
    (dispatch.state === PaymentDispatchState.Dispatching ||
      dispatch.state === PaymentDispatchState.CheckingStatus) &&
    dispatch.leaseExpiresAt !== null &&
    dispatch.leaseExpiresAt <= now
  );
}

function paymentOutcomeName(status: PaymentStatus): string {
  if (status === PaymentStatus.Completed) {
    return 'completed';
  }
  if (status === PaymentStatus.Failed || status === PaymentStatus.Rejected) {
    return 'failed';
  }
  if (status === PaymentStatus.Unknown) {
    return 'unknown';
  }
  return 'pending';
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 160) : 'UnknownError';
}

function serializePayment(payment: {
  id: number;
  serviceId: number;
  billAmount: { toFixed: (decimalPlaces: number) => string };
  serviceFee: { toFixed: (decimalPlaces: number) => string };
  totalAmount: { toFixed: (decimalPlaces: number) => string };
  status: string;
  rejectionReason?: string | null;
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
    ...(payment.rejectionReason
      ? { rejectionReason: payment.rejectionReason }
      : {}),
    billerReference: payment.billerReference,
    createdAt: payment.createdAt,
  };
}

function serializeRefundRequest(refundRequest: {
  id: number;
  paymentId: number;
  amount: { toFixed: (decimalPlaces: number) => string };
  reason: string;
  status: RefundRequestStatus;
  createdAt: Date;
}) {
  return {
    id: refundRequest.id,
    paymentId: refundRequest.paymentId,
    amount: refundRequest.amount.toFixed(2),
    reason: refundRequest.reason,
    status: refundRequest.status,
    createdAt: refundRequest.createdAt,
  };
}

function isUniqueConstraintViolation(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function ensureRefundCustomer(
  actor: AuthenticatedAccount | null,
): asserts actor is AuthenticatedAccount {
  if (!actor) {
    throw new UnauthorizedException('Authentication is required.');
  }
  ensureCustomer(actor);
}

function ensureCustomer(actor: AuthenticatedAccount): void {
  if (actor.accountType !== AccountType.Customer) {
    throw new ForbiddenException('Only customers can access payments.');
  }
}

function resolvePaymentTargetAccount(
  actor: AuthenticatedAccount,
  input: CreatePaymentInput,
): number {
  if (actor.accountType === AccountType.Customer) {
    if (input.customerAccountId !== undefined) {
      throw new BadRequestException(
        'customerAccountId is only allowed for agent payments.',
      );
    }
    return actor.id;
  }
  if (actor.accountType === AccountType.Agent) {
    if (input.customerAccountId === undefined) {
      throw new BadRequestException(
        'customerAccountId is required for agent payments.',
      );
    }
    return input.customerAccountId;
  }
  throw new ForbiddenException('Only customers and agents can create payments.');
}
