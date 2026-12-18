import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { AccountType } from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { cairoDayBounds } from '../common/cairo-date';
import { RECONCILIATION_REPORT_CREATED_EVENT } from '../events/event-contracts';
import { OutboxService } from '../events/outbox.service';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import type { SettlementInput } from '../operations/operations.dto';

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly outbox: OutboxService,
  ) {}

  async uploadSettlement(actor: AuthenticatedAccount, input: SettlementInput) {
    ensureSupportOrAdmin(actor);
    if (
      !input.providerName.trim() ||
      !input.fileName.trim() ||
      !input.rows.length
    ) {
      throw new BadRequestException(
        'providerName, fileName, and at least one settlement row are required.',
      );
    }

    const contentHash = createHash('sha256')
      .update(
        stableJson({
          providerName: input.providerName.trim().toLowerCase(),
          settlementDate: input.settlementDate,
          rows: input.rows,
        }),
      )
      .digest('hex');

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const duplicate = await transaction.settlementFile.findUnique({
          where: { contentHash },
          include: {
            reports: { orderBy: { createdAt: 'asc' }, take: 1 },
          },
        });
        if (duplicate) {
          return settlementResponse(duplicate);
        }

        const { start, end } = cairoDayBounds(input.settlementDate);
        const payments = await transaction.payment.findMany({
          where: {
            createdAt: { gte: start, lt: end },
            service: {
              is: {
                biller: {
                  is: {
                    name: {
                      equals: input.providerName,
                      mode: 'insensitive',
                    },
                  },
                },
              },
            },
          },
          select: {
            id: true,
            billerReference: true,
            totalAmount: true,
            status: true,
          },
        });
        const byReference = new Map<string, (typeof payments)[number]>();
        for (const payment of payments) {
          if (payment.billerReference) {
            byReference.set(payment.billerReference, payment);
          }
        }
        const seenReferences = new Set<string>();
        const differences: Prisma.InputJsonObject[] = [];
        let matchedCount = 0;

        for (const row of input.rows) {
          const reference =
            typeof row['billerReference'] === 'string'
              ? row['billerReference'].trim()
              : '';
          const local = reference ? byReference.get(reference) : undefined;
          if (!local) {
            differences.push({
              billerReference: reference,
              difference: 'Missing in PayLink',
            });
            continue;
          }
          seenReferences.add(reference);

          const rawStatus = row['status'];
          const settlementOutcome = settlementPaymentOutcome(rawStatus);
          const settlementAmount = row['amount'];
          const amountIsValid =
            typeof settlementAmount === 'string' &&
            /^\d+(?:\.\d{1,2})?$/.test(settlementAmount);

          if (local.status === 'Unknown' && settlementOutcome !== null) {
            local.status = await this.payments.resolveUnknownFromSettlement(
              transaction,
              local.id,
              settlementOutcome,
              actor.id,
            );
          }

          let isMismatch = false;
          if (settlementOutcome === null) {
            differences.push({
              billerReference: reference,
              difference: 'Invalid settlement status',
            });
            isMismatch = true;
          } else if (
            (settlementOutcome === 'paid' && local.status !== 'Completed') ||
            (settlementOutcome === 'failed' &&
              local.status !== 'Failed' &&
              local.status !== 'Refunded' &&
              local.status !== 'Rejected')
          ) {
            differences.push({
              billerReference: reference,
              difference: 'Payment status mismatch',
              payLinkStatus: local.status,
              ...(typeof rawStatus === 'string'
                ? { settlementStatus: rawStatus }
                : {}),
            });
            isMismatch = true;
          }

          if (!amountIsValid) {
            differences.push({
              billerReference: reference,
              difference: 'Invalid settlement amount',
            });
            isMismatch = true;
          } else if (
            settlementOutcome === 'paid' &&
            local.status === 'Completed'
          ) {
            const settlementDecimal = new Prisma.Decimal(settlementAmount);
            const localDecimal = new Prisma.Decimal(
              decimalText(local.totalAmount),
            );
            if (!settlementDecimal.eq(localDecimal)) {
              differences.push({
                billerReference: reference,
                difference: 'Amount mismatch',
                settlementAmount: settlementDecimal.toFixed(2),
                payLinkAmount: localDecimal.toFixed(2),
              });
              isMismatch = true;
            }
          }

          if (!isMismatch) {
            matchedCount++;
          }
        }

        for (const payment of payments) {
          const reference = payment.billerReference ?? '';
          if (payment.status === 'Unknown' && !seenReferences.has(reference)) {
            await this.payments.resolveUnknownFromSettlement(
              transaction,
              payment.id,
              'failed',
              actor.id,
            );
          } else if (
            payment.status === 'Completed' &&
            !seenReferences.has(reference)
          ) {
            differences.push({
              paymentId: payment.id,
              billerReference: reference,
              difference: 'Missing in settlement',
            });
          }
        }

        const settlement = await transaction.settlementFile.create({
          data: {
            providerName: input.providerName,
            fileName: input.fileName,
            contentHash,
            settlementDate: new Date(`${input.settlementDate}T00:00:00.000Z`),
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
        await this.outbox.record(transaction, {
          eventType: RECONCILIATION_REPORT_CREATED_EVENT,
          aggregateType: 'SettlementFile',
          aggregateId: String(settlement.id),
          deduplicationKey: `reconciliation-report:${report.id}`,
          payload: {
            settlementId: settlement.id,
            reportId: report.id,
            status: report.status,
            matchedCount,
            mismatchedCount,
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
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) {
        throw error;
      }
      const duplicate = await this.prisma.settlementFile.findUnique({
        where: { contentHash },
        include: {
          reports: { orderBy: { createdAt: 'asc' }, take: 1 },
        },
      });
      if (!duplicate) {
        throw error;
      }
      return settlementResponse(duplicate);
    }
  }

  async listReports(actor: AuthenticatedAccount) {
    ensureSupportOrAdmin(actor);
    return this.prisma.reconciliationReport.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        status: true,
        matchedCount: true,
        mismatchedCount: true,
        differences: true,
        createdAt: true,
        settlement: {
          select: {
            id: true,
            providerName: true,
            fileName: true,
            settlementDate: true,
            status: true,
          },
        },
      },
    });
  }

  async getReport(actor: AuthenticatedAccount, reportId: number) {
    ensureSupportOrAdmin(actor);
    const report = await this.prisma.reconciliationReport.findUnique({
      where: { id: reportId },
      select: {
        id: true,
        status: true,
        matchedCount: true,
        mismatchedCount: true,
        differences: true,
        createdAt: true,
        settlement: {
          select: {
            id: true,
            providerName: true,
            fileName: true,
            settlementDate: true,
            status: true,
          },
        },
      },
    });
    if (!report) {
      throw new NotFoundException(
        `Reconciliation report ${reportId} not found.`,
      );
    }
    return report;
  }
}

function ensureSupportOrAdmin(actor: AuthenticatedAccount): void {
  if (
    actor.accountType !== AccountType.Admin &&
    actor.accountType !== AccountType.Support
  ) {
    throw new ForbiddenException('Admin or Support access is required.');
  }
}

function settlementPaymentOutcome(status: unknown): 'paid' | 'failed' | null {
  if (status === undefined) {
    return 'paid';
  }
  if (typeof status !== 'string') {
    return null;
  }
  const normalized = status.trim().toLowerCase();
  if (['completed', 'paid', 'success', 'received'].includes(normalized)) {
    return 'paid';
  }
  if (['failed', 'refused', 'rejected', 'not_received'].includes(normalized)) {
    return 'failed';
  }
  return null;
}

function decimalText(value: unknown): string {
  if (value instanceof Prisma.Decimal) {
    return value.toString();
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  throw new TypeError('Expected a decimal-compatible settlement amount.');
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function settlementResponse(settlement: {
  id: number;
  reports: Array<{
    id: number;
    matchedCount: number;
    mismatchedCount: number;
    differences: Prisma.JsonValue;
  }>;
}) {
  const report = settlement.reports[0];
  if (!report) {
    throw new Error(
      `Settlement ${settlement.id} has no reconciliation report.`,
    );
  }
  return {
    settlementId: settlement.id,
    reportId: report.id,
    matchedCount: report.matchedCount,
    mismatchedCount: report.mismatchedCount,
    differences: report.differences,
  };
}
