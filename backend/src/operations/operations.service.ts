import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AccountType,
  NotificationChannel,
  NotificationDeliveryStatus,
  VerificationLevel,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import type { SettlementInput } from './operations.dto';

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  async verifyCustomer(actor: AuthenticatedAccount, customerId: number) {
    ensureAdmin(actor);
    const account = await this.prisma.account.findUnique({
      where: { id: customerId },
    });
    if (!account || account.accountType !== AccountType.Customer) {
      throw new NotFoundException(`Customer ${customerId} not found.`);
    }

    const updated = await this.prisma.account.update({
      where: { id: customerId },
      data: { verificationLevel: VerificationLevel.Verified },
    });
    await this.writeAudit(
      actor,
      'CUSTOMER_VERIFIED',
      'Account',
      customerId,
      'customer_verification',
      { previousLevel: account.verificationLevel, newLevel: 'Verified' },
    );
    return { id: updated.id, verificationLevel: updated.verificationLevel };
  }

  async setAccountStatus(
    actor: AuthenticatedAccount,
    accountId: number,
    input: { status: 'Active' | 'Blocked' },
  ) {
    ensureSupportOrAdmin(actor);
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { id: true, status: true, accountType: true },
    });
    if (!account) {
      throw new NotFoundException(`Account ${accountId} not found.`);
    }
    if (account.accountType !== AccountType.Customer) {
      throw new BadRequestException('Only customer accounts can be managed here.');
    }
    const status =
      input.status === 'Blocked' ? AccountStatus.Blocked : AccountStatus.Active;
    const updated = await this.prisma.account.update({
      where: { id: accountId },
      data: { status },
    });
    await this.writeAudit(
      actor,
      status === AccountStatus.Blocked
        ? 'ACCOUNT_BLOCKED'
        : 'ACCOUNT_UNBLOCKED',
      'Account',
      accountId,
      'account_status_changed',
      { previousStatus: account.status, newStatus: status },
    );
    return { id: updated.id, status: updated.status };
  }

  async searchPayments(actor: AuthenticatedAccount, reference: string) {
    ensureSupportOrAdmin(actor);
    const trimmed = reference.trim();
    if (!trimmed) {
      throw new BadRequestException('reference is required.');
    }
    return this.prisma.payment.findMany({
      where: { billerReference: { contains: trimmed, mode: 'insensitive' } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        billAmount: true,
        serviceFee: true,
        totalAmount: true,
        status: true,
        rejectionReason: true,
        billerReference: true,
        createdAt: true,
        wallet: {
          select: {
            account: { select: supportCustomerSelect },
          },
        },
        service: {
          select: {
            serviceName: true,
            biller: { select: { name: true } },
          },
        },
      },
    });
  }

  async getPayment(actor: AuthenticatedAccount, paymentId: number) {
    ensureSupportOrAdmin(actor);
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        billAmount: true,
        serviceFee: true,
        totalAmount: true,
        status: true,
        rejectionReason: true,
        billerReference: true,
        createdAt: true,
        wallet: {
          select: {
            account: { select: supportCustomerSelect },
          },
        },
        service: {
          select: {
            serviceName: true,
            biller: { select: { name: true } },
          },
        },
        statusHistory: {
          orderBy: { changedAt: 'asc' },
          select: { oldStatus: true, newStatus: true, changedAt: true },
        },
        refundRequests: {
          select: {
            id: true,
            amount: true,
            reason: true,
            status: true,
            createdAt: true,
            supportAccountId: true,
          },
        },
      },
    });
    if (!payment) {
      throw new NotFoundException(`Payment ${paymentId} not found.`);
    }
    return payment;
  }

  async listPendingRefundRequests(actor: AuthenticatedAccount) {
    ensureSupportOrAdmin(actor);
    return this.prisma.refundRequest.findMany({
      where: { status: { in: ['Pending', 'PendingReview'] } },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true,
        paymentId: true,
        amount: true,
        reason: true,
        status: true,
        createdAt: true,
        payment: {
          select: {
            id: true,
            billerReference: true,
            status: true,
            totalAmount: true,
            wallet: {
              select: {
                account: { select: supportCustomerSelect },
              },
            },
            service: {
              select: {
                serviceName: true,
                biller: { select: { name: true } },
              },
            },
          },
        },
      },
    });
  }

  async approveRefund(actor: AuthenticatedAccount, requestId: number) {
    ensureSupportOrAdmin(actor);
    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.refundRequest.findUnique({
        where: { id: requestId },
        include: {
          payment: {
            select: {
              status: true,
              walletId: true,
              wallet: { select: { accountId: true } },
            },
          },
        },
      });
      if (!request) {
        throw new NotFoundException(`Refund request ${requestId} not found.`);
      }
      if (request.status !== 'Pending' && request.status !== 'PendingReview') {
        throw new BadRequestException(
          `Refund request ${requestId} cannot be approved from status ${request.status}.`,
        );
      }
      if (request.payment.status !== 'Completed') {
        throw new BadRequestException(
          'Only completed payments can be refunded.',
        );
      }

      const claimed = await transaction.refundRequest.updateMany({
        where: {
          id: requestId,
          status: { in: ['Pending', 'PendingReview'] },
        },
        data: { status: 'Approved', supportAccountId: actor.id },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(
          `Refund request ${requestId} is no longer pending review.`,
        );
      }

      const updated = await transaction.refundRequest.update({
        where: { id: requestId },
        data: { status: 'Approved', supportAccountId: actor.id },
      });
      await transaction.ledgerEntry.create({
        data: {
          walletId: request.payment.walletId,
          paymentId: request.paymentId,
          entryType: 'RefundCredit',
          balanceType: 'Available',
          amount: request.amount,
        },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'REFUND_REQUEST_APPROVED',
          entityType: 'RefundRequest',
          entityId: requestId,
          reason: 'refund_approved',
          details: {
            paymentId: request.paymentId,
            amount: decimalText(request.amount),
          },
        },
      });
      await this.enqueueRefundDecision(
        transaction,
        request.payment.wallet.accountId,
        request.paymentId,
        request.amount,
        'approved',
      );
      return updated;
    });
  }

  async rejectRefund(
    actor: AuthenticatedAccount,
    requestId: number,
    input: unknown,
  ) {
    ensureSupportOrAdmin(actor);
    const reason = parseRejectReason(input);
    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.refundRequest.findUnique({
        where: { id: requestId },
        include: {
          payment: {
            select: { wallet: { select: { accountId: true } } },
          },
        },
      });
      if (!request) {
        throw new NotFoundException(`Refund request ${requestId} not found.`);
      }
      if (request.status !== 'Pending' && request.status !== 'PendingReview') {
        throw new BadRequestException(
          `Refund request ${requestId} cannot be rejected from status ${request.status}.`,
        );
      }

      const claimed = await transaction.refundRequest.updateMany({
        where: {
          id: requestId,
          status: { in: ['Pending', 'PendingReview'] },
        },
        data: { status: 'Rejected', supportAccountId: actor.id },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException(
          `Refund request ${requestId} is no longer pending review.`,
        );
      }

      const updated = await transaction.refundRequest.update({
        where: { id: requestId },
        data: { status: 'Rejected', supportAccountId: actor.id },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'REFUND_REQUEST_REJECTED',
          entityType: 'RefundRequest',
          entityId: requestId,
          reason,
          details: {
            paymentId: request.paymentId,
            amount: decimalText(request.amount),
          },
        },
      });
      await this.enqueueRefundDecision(
        transaction,
        request.payment.wallet.accountId,
        request.paymentId,
        request.amount,
        'rejected',
      );
      return updated;
    });
  }

  async listLimits(actor: AuthenticatedAccount) {
    ensureAdmin(actor);
    return this.prisma.paymentLimit.findMany({
      where: { isActive: true },
      orderBy: { verificationLevel: 'asc' },
    });
  }

  async updateLimit(
    actor: AuthenticatedAccount,
    limitId: number,
    input: unknown,
  ) {
    ensureAdmin(actor);
    const body = parseLimitInput(input);
    const existing = await this.prisma.paymentLimit.findUnique({
      where: { id: limitId },
    });
    if (!existing) {
      throw new NotFoundException(`Payment limit ${limitId} not found.`);
    }
    const updated = await this.prisma.paymentLimit.update({
      where: { id: limitId },
      data: body,
    });
    await this.writeAudit(
      actor,
      'PAYMENT_LIMIT_UPDATED',
      'PaymentLimit',
      limitId,
      'payment_limit_updated',
      body,
    );
    return updated;
  }

  uploadSettlement(actor: AuthenticatedAccount, input: SettlementInput) {
    return this.reconciliation.uploadSettlement(actor, input);
  }

  listReports(actor: AuthenticatedAccount) {
    return this.reconciliation.listReports(actor);
  }

  getReport(actor: AuthenticatedAccount, reportId: number) {
    return this.reconciliation.getReport(actor, reportId);
  }

  async listAuditLogs(
    actor: AuthenticatedAccount,
    page: number,
    limit: number,
  ) {
    ensureAdmin(actor);
    const safePage = Number.isInteger(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isInteger(limit) && limit > 0 && limit <= 100 ? limit : 20;
    const skip = (safePage - 1) * safeLimit;
    const [items, total] = await Promise.all([
      this.prisma.auditRecord.findMany({
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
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
      this.prisma.auditRecord.count(),
    ]);
    return { items, total, page: safePage, limit: safeLimit };
  }

  async dailySummary(actor: AuthenticatedAccount) {
    ensureAdmin(actor);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);

    const [aggregate, totalPayments, failedPayments] = await Promise.all([
      this.prisma.payment.aggregate({
        where: { createdAt: { gte: start, lt: end } },
        _sum: {
          totalAmount: true,
          serviceFee: true,
          agentCommission: true,
        },
      }),
      this.prisma.payment.count({
        where: { createdAt: { gte: start, lt: end } },
      }),
      this.prisma.payment.count({
        where: {
          createdAt: { gte: start, lt: end },
          status: { in: ['Failed', 'Refunded'] },
        },
      }),
    ]);
    return {
      date: start.toISOString().slice(0, 10),
      totalPayments,
      failedPayments,
      totalAmount: decimalText(aggregate._sum.totalAmount),
      totalFees: decimalText(aggregate._sum.serviceFee),
      totalCommissions: decimalText(aggregate._sum.agentCommission),
    };
  }

  private async writeAudit(
    actor: AuthenticatedAccount,
    action: string,
    entityType: string,
    entityId: number,
    reason: string,
    details: Record<string, unknown>,
  ) {
    await this.prisma.auditRecord.create({
      data: {
        actorAccountId: actor.id,
        action,
        entityType,
        entityId,
        reason,
        details: toJsonDetails(details),
      },
    });
  }

  private enqueueRefundDecision(
    transaction: Prisma.TransactionClient,
    accountId: number,
    paymentId: number,
    amount: Prisma.Decimal,
    decision: 'approved' | 'rejected',
  ) {
    const message =
      decision === 'approved'
        ? `Your refund request for ${amount.toFixed(2)} EGP was approved and credited to your wallet.`
        : `Your refund request for ${amount.toFixed(2)} EGP was rejected.`;
    return transaction.notification.createMany({
      data: [NotificationChannel.SMS, NotificationChannel.Push].map(
        (channel) => ({
          accountId,
          paymentId,
          channel,
          message,
          deliveryStatus: NotificationDeliveryStatus.Pending,
          nextAttemptAt: new Date(),
        }),
      ),
    });
  }
}

function ensureAdmin(actor: AuthenticatedAccount) {
  if (actor.accountType !== AccountType.Admin) {
    throw new ForbiddenException('Only admins can perform this operation.');
  }
}

function ensureSupportOrAdmin(actor: AuthenticatedAccount) {
  if (
    actor.accountType !== AccountType.Support &&
    actor.accountType !== AccountType.Admin
  ) {
    throw new ForbiddenException(
      'Only support staff or admins can perform this operation.',
    );
  }
}

const supportCustomerSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  accountType: true,
  status: true,
} as const;

function parseRejectReason(input: unknown): string {
  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    typeof (input as Record<string, unknown>)['reason'] === 'string'
  ) {
    const reason = (
      (input as Record<string, unknown>)['reason'] as string
    ).trim();
    if (reason) return reason.slice(0, 1000);
  }
  return 'refund_rejected';
}

function parseLimitInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('Request body must be an object.');
  }
  const body = input as Record<string, unknown>;
  const allowed = ['dailyLimit', 'minPayment', 'maxPayment', 'isActive'];
  const update: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] !== undefined) update[key] = body[key];
  }
  if (Object.keys(update).length === 0) {
    throw new BadRequestException('At least one limit field is required.');
  }
  for (const key of ['dailyLimit', 'minPayment', 'maxPayment']) {
    if (update[key] !== undefined) {
      if (
        typeof update[key] !== 'string' ||
        !/^\d+(?:\.\d{1,2})?$/.test(update[key] as string)
      ) {
        throw new BadRequestException(
          `${key} must be a decimal string with up to two places.`,
        );
      }
      update[key] = new Prisma.Decimal(update[key] as string);
      if ((update[key] as Prisma.Decimal).isNegative()) {
        throw new BadRequestException(`${key} must not be negative.`);
      }
    }
  }
  if (
    update['isActive'] !== undefined &&
    typeof update['isActive'] !== 'boolean'
  ) {
    throw new BadRequestException('isActive must be a boolean.');
  }
  return update;
}

function decimalText(value: unknown): string {
  if (value == null) return '0.00';
  if (typeof value === 'object' && 'toFixed' in value) {
    return (value as { toFixed: (places: number) => string }).toFixed(2);
  }
  if (typeof value === 'string') {
    return new Prisma.Decimal(value).toFixed(2);
  }
  if (typeof value === 'number') {
    return new Prisma.Decimal(value).toFixed(2);
  }
  return '0.00';
}

function toJsonDetails(input: Record<string, unknown>): Prisma.InputJsonObject {
  const result: Record<string, Prisma.InputJsonValue> = {};
  for (const [key, value] of Object.entries(input)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      result[key] = value;
    } else if (value instanceof Prisma.Decimal) {
      result[key] = value.toString();
    }
  }
  return result as Prisma.InputJsonObject;
}
