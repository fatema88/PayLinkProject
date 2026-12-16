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
  VerificationLevel,
} from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import type { SettlementInput } from './operations.dto';

@Injectable()
export class OperationsService {
  constructor(private readonly prisma: PrismaService) {}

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
      select: { id: true, status: true },
    });
    if (!account) {
      throw new NotFoundException(`Account ${accountId} not found.`);
    }
    const status =
      input.status === 'Blocked' ? AccountStatus.Blocked : AccountStatus.Active;
    const updated = await this.prisma.account.update({
      where: { id: accountId },
      data: { status },
    });
    await this.writeAudit(
      actor,
      status === AccountStatus.Blocked ? 'ACCOUNT_BLOCKED' : 'ACCOUNT_UNBLOCKED',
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
      include: {
        wallet: { include: { account: true } },
        service: true,
      },
    });
  }

  async getPayment(actor: AuthenticatedAccount, paymentId: number) {
    ensureSupportOrAdmin(actor);
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        wallet: { include: { account: true } },
        service: true,
        statusHistory: { orderBy: { changedAt: 'asc' } },
        refundRequests: true,
        notifications: true,
      },
    });
    if (!payment) {
      throw new NotFoundException(`Payment ${paymentId} not found.`);
    }
    return payment;
  }

  async approveRefund(actor: AuthenticatedAccount, requestId: number) {
    ensureSupportOrAdmin(actor);
    const request = await this.prisma.refundRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) {
      throw new NotFoundException(`Refund request ${requestId} not found.`);
    }
    if (request.status !== 'Pending' && request.status !== 'PendingReview') {
      throw new BadRequestException(
        `Refund request ${requestId} cannot be approved from status ${request.status}.`,
      );
    }
    const updated = await this.prisma.refundRequest.update({
      where: { id: requestId },
      data: { status: 'Approved', supportAccountId: actor.id },
    });
    await this.writeAudit(
      actor,
      'REFUND_REQUEST_APPROVED',
      'RefundRequest',
      requestId,
      'refund_approved',
      { paymentId: request.paymentId, amount: decimalText(request.amount) },
    );
    return updated;
  }

  async rejectRefund(
    actor: AuthenticatedAccount,
    requestId: number,
    input: unknown,
  ) {
    ensureSupportOrAdmin(actor);
    const reason = parseRejectReason(input);
    const request = await this.prisma.refundRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) {
      throw new NotFoundException(`Refund request ${requestId} not found.`);
    }
    if (request.status !== 'Pending' && request.status !== 'PendingReview') {
      throw new BadRequestException(
        `Refund request ${requestId} cannot be rejected from status ${request.status}.`,
      );
    }
    const updated = await this.prisma.refundRequest.update({
      where: { id: requestId },
      data: { status: 'Rejected', supportAccountId: actor.id },
    });
    await this.writeAudit(
      actor,
      'REFUND_REQUEST_REJECTED',
      'RefundRequest',
      requestId,
      reason,
      { paymentId: request.paymentId, amount: decimalText(request.amount) },
    );
    return updated;
  }

  async listLimits(actor: AuthenticatedAccount) {
    ensureAdmin(actor);
    return this.prisma.paymentLimit.findMany({
      where: { isActive: true },
      orderBy: { verificationLevel: 'asc' },
    });
  }

  async updateLimit(actor: AuthenticatedAccount, limitId: number, input: unknown) {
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

  async uploadSettlement(actor: AuthenticatedAccount, input: SettlementInput) {
    ensureSupportOrAdmin(actor);
    if (!input.providerName.trim() || !input.fileName.trim() || !input.rows.length) {
      throw new BadRequestException(
        'providerName, fileName, and at least one settlement row are required.',
      );
    }

    const references = input.rows
      .map((row) => row['billerReference'])
      .filter((value): value is string => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean);

    const payments = await this.prisma.payment.findMany({
      where: references.length
        ? { billerReference: { in: references } }
        : { id: -1 },
      select: {
        id: true,
        billerReference: true,
        totalAmount: true,
        status: true,
      },
    });
    const byReference = new Map(
      payments.map((payment) => [payment.billerReference, payment]),
    );
    const differences: Prisma.InputJsonObject[] = [];
    let matchedCount = 0;
    for (const row of input.rows) {
      const reference =
        typeof row['billerReference'] === 'string'
          ? row['billerReference'].trim()
          : '';
      const local = reference ? byReference.get(reference) : undefined;
      if (!local) {
        differences.push({ billerReference: reference, difference: 'Missing in PayLink' });
        continue;
      }
      const settlementAmount = String(row['amount'] ?? '');
      const localAmount = decimalText(local.totalAmount);
      if (
        settlementAmount !== '' &&
        settlementAmount !== localAmount
      ) {
        differences.push({
          billerReference: reference,
          difference: 'Amount mismatch',
          settlementAmount,
          payLinkAmount: localAmount,
        });
      } else {
        matchedCount++;
      }
    }

    return this.prisma.$transaction(async (transaction) => {
      const settlement = await transaction.settlementFile.create({
        data: {
          providerName: input.providerName,
          fileName: input.fileName,
          content: input.rows as Prisma.InputJsonArray,
          status: 'Received',
        },
      });
      const mismatchedCount = differences.length;
      const report = await transaction.reconciliationReport.create({
        data: {
          settlementId: settlement.id,
          status: mismatchedCount === 0 ? 'Reconciled' : 'DifferencesFound',
          matchedCount,
          mismatchedCount,
          differences: differences as Prisma.InputJsonArray,
        },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'SETTLEMENT_UPLOADED',
          entityType: 'SettlementFile',
          entityId: settlement.id,
          reason: 'settlement_received',
          details: {
            providerName: input.providerName,
            fileName: input.fileName,
            reportId: report.id,
          },
        },
      });
      return {
        settlementId: settlement.id,
        reportId: report.id,
        matchedCount,
        mismatchedCount,
        differences,
      };
    });
  }

  async listReports(actor: AuthenticatedAccount) {
    ensureSupportOrAdmin(actor);
    return this.prisma.reconciliationReport.findMany({
      orderBy: { createdAt: 'desc' },
      include: { settlement: true },
    });
  }

  async getReport(actor: AuthenticatedAccount, reportId: number) {
    ensureSupportOrAdmin(actor);
    const report = await this.prisma.reconciliationReport.findUnique({
      where: { id: reportId },
      include: { settlement: true },
    });
    if (!report) {
      throw new NotFoundException(`Reconciliation report ${reportId} not found.`);
    }
    return report;
  }

  async listAuditLogs(actor: AuthenticatedAccount, page: number, limit: number) {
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
        include: { actor: true },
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
          status: 'Failed',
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

function parseRejectReason(input: unknown): string {
  if (
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    typeof (input as Record<string, unknown>)['reason'] === 'string'
  ) {
    const reason = ((input as Record<string, unknown>)['reason'] as string).trim();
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
  if (update['isActive'] !== undefined && typeof update['isActive'] !== 'boolean') {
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
