import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  parseCreateFeeRuleDto,
  parseUpdateFeeRuleDto,
} from './fee-rules.dto';

@Injectable()
export class FeeRulesService {
  constructor(private readonly prisma: PrismaService) {}

  async listFeeRules(actor: AuthenticatedAccount) {
    ensureAdmin(actor);
    return this.prisma.feeRule.findMany({
      orderBy: [{ serviceId: 'asc' }, { id: 'desc' }],
    });
  }

  async createFeeRule(actor: AuthenticatedAccount, input: unknown) {
    ensureAdmin(actor);
    const data = parseCreateFeeRuleDto(input);
    ensureNonNegativeFeeValue(data.feeValue);

    return this.prisma.$transaction(async (transaction) => {
      const service = await transaction.service.findUnique({
        where: { id: data.serviceId },
        select: { id: true },
      });
      if (!service) {
        throw new NotFoundException(`Service ${data.serviceId} not found.`);
      }

      let feeRule: Awaited<ReturnType<typeof transaction.feeRule.create>>;
      try {
        feeRule = await transaction.feeRule.create({ data });
      } catch (error) {
        if (isForeignKeyError(error)) {
          throw new NotFoundException(
            `Service ${data.serviceId} not found.`,
          );
        }
        throw error;
      }
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'FEE_RULE_CREATED',
          entityType: 'FeeRule',
          entityId: feeRule.id,
          reason: 'fee_rule_created',
          details: toAuditDetails(data),
        },
      });
      return feeRule;
    });
  }

  async updateFeeRule(
    actor: AuthenticatedAccount,
    ruleId: number,
    input: unknown,
  ) {
    ensureAdmin(actor);
    const data = parseUpdateFeeRuleDto(input);
    if (data.feeValue !== undefined) {
      ensureNonNegativeFeeValue(data.feeValue);
    }

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const feeRule = await transaction.feeRule.update({
          where: { id: ruleId },
          data,
        });
        ensureNonNegativeFeeValue(feeRule.feeValue);
        ensureTieredConfiguration(feeRule);
        await transaction.auditRecord.create({
          data: {
            actorAccountId: actor.id,
            action: 'FEE_RULE_UPDATED',
            entityType: 'FeeRule',
            entityId: ruleId,
            reason: 'fee_rule_updated',
            details: toAuditDetails(data),
          },
        });
        return feeRule;
      });
    } catch (error) {
      if (isMissingRecordError(error)) {
        throw new NotFoundException(`FeeRule ${ruleId} not found.`);
      }
      throw error;
    }
  }

  async deleteFeeRule(actor: AuthenticatedAccount, ruleId: number) {
    ensureAdmin(actor);

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existingFeeRule = await transaction.feeRule.findUnique({
          where: { id: ruleId },
          select: {
            serviceId: true,
            feeType: true,
            feeValue: true,
            minFee: true,
            tierThreshold: true,
            tierHighValue: true,
          },
        });
        if (!existingFeeRule) {
          throw new NotFoundException(`FeeRule ${ruleId} not found.`);
        }

        const details = toAuditDetails(existingFeeRule);
        const feeRule = await transaction.feeRule.delete({
          where: { id: ruleId },
        });
        await transaction.auditRecord.create({
          data: {
            actorAccountId: actor.id,
            action: 'FEE_RULE_DELETED',
            entityType: 'FeeRule',
            entityId: ruleId,
            reason: 'fee_rule_deleted',
            details,
          },
        });
        return feeRule;
      });
    } catch (error) {
      if (isMissingRecordError(error)) {
        throw new NotFoundException(`FeeRule ${ruleId} not found.`);
      }
      throw error;
    }
  }
}

function ensureAdmin(actor: AuthenticatedAccount): void {
  if (actor.accountType !== 'Admin') {
    throw new ForbiddenException('Only admins can manage fee rules.');
  }
}

function ensureNonNegativeFeeValue(feeValue: Prisma.Decimal): void {
  if (feeValue.isNegative()) {
    throw new BadRequestException('feeValue must not be negative.');
  }
}

function ensureTieredConfiguration(feeRule: {
  feeType: string;
  tierThreshold?: Prisma.Decimal | null;
  tierHighValue?: Prisma.Decimal | null;
}): void {
  if (
    feeRule.feeType === 'Tiered' &&
    (feeRule.tierThreshold == null || feeRule.tierHighValue == null)
  ) {
    throw new BadRequestException(
      'Tiered fee rules require tierThreshold and tierHighValue.',
    );
  }
}

function isMissingRecordError(error: unknown): boolean {
  return isPrismaErrorCode(error, 'P2025');
}

function isForeignKeyError(error: unknown): boolean {
  return isPrismaErrorCode(error, 'P2003');
}

function isPrismaErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

function toAuditDetails(
  input: Record<string, unknown> | object,
): Prisma.InputJsonObject {
  const details: Record<string, Prisma.InputJsonValue | null> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value instanceof Prisma.Decimal) {
      details[key] = value.toString();
    } else if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      details[key] = value;
    }
  }
  return details;
}
