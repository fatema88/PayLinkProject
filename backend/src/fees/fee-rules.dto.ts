import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { FeeType } from '../../generated/prisma/enums';

export interface CreateFeeRuleInput {
  serviceId: number;
  feeType: FeeType;
  feeValue: Prisma.Decimal;
  minFee?: Prisma.Decimal | null;
  tierThreshold?: Prisma.Decimal | null;
  tierHighValue?: Prisma.Decimal | null;
}

export interface UpdateFeeRuleInput {
  feeType?: FeeType;
  feeValue?: Prisma.Decimal;
  minFee?: Prisma.Decimal | null;
  tierThreshold?: Prisma.Decimal | null;
  tierHighValue?: Prisma.Decimal | null;
}

type OptionalMoney =
  | { present: false }
  | { present: true; value: Prisma.Decimal | null };

const MAX_DECIMAL_12_4 = new Prisma.Decimal('99999999.9999');

export function parseCreateFeeRuleDto(input: unknown): CreateFeeRuleInput {
  const body = asRecord(input);
  const serviceId = body['serviceId'];
  if (
    typeof serviceId !== 'number' ||
    !Number.isInteger(serviceId) ||
    serviceId <= 0
  ) {
    throw new BadRequestException('serviceId must be a positive integer.');
  }

  const feeType = parseFeeType(body['feeType']);
  const feeValue = parseMoney(body['feeValue'], 'feeValue');
  const minFee = parseOptionalMoney(body, 'minFee');
  const tierThreshold = parseOptionalMoney(body, 'tierThreshold');
  const tierHighValue = parseOptionalMoney(body, 'tierHighValue');
  validateTieredValues(
    feeType,
    tierThreshold.present ? tierThreshold.value : undefined,
    tierHighValue.present ? tierHighValue.value : undefined,
  );

  return {
    serviceId,
    feeType,
    feeValue,
    ...(minFee.present ? { minFee: minFee.value } : {}),
    ...(tierThreshold.present ? { tierThreshold: tierThreshold.value } : {}),
    ...(tierHighValue.present ? { tierHighValue: tierHighValue.value } : {}),
  };
}

export function parseUpdateFeeRuleDto(input: unknown): UpdateFeeRuleInput {
  const body = asRecord(input);
  const update: UpdateFeeRuleInput = {};

  if (body['feeType'] !== undefined) {
    update.feeType = parseFeeType(body['feeType']);
  }
  if (body['feeValue'] !== undefined) {
    update.feeValue = parseMoney(body['feeValue'], 'feeValue');
  }
  if (body['minFee'] !== undefined) {
    update.minFee = parseNullableMoney(body['minFee'], 'minFee');
  }
  if (body['tierThreshold'] !== undefined) {
    update.tierThreshold = parseNullableMoney(
      body['tierThreshold'],
      'tierThreshold',
    );
  }
  if (body['tierHighValue'] !== undefined) {
    update.tierHighValue = parseNullableMoney(
      body['tierHighValue'],
      'tierHighValue',
    );
  }
  if (Object.keys(update).length === 0) {
    throw new BadRequestException('At least one fee rule field is required.');
  }

  return update;
}

function parseFeeType(value: unknown): FeeType {
  if (
    value === FeeType.Fixed ||
    value === FeeType.Percentage ||
    value === FeeType.Tiered
  ) {
    return value;
  }
  throw new BadRequestException(
    'feeType must be Fixed, Percentage, or Tiered.',
  );
}

function parseOptionalMoney(
  body: Record<string, unknown>,
  field: string,
): OptionalMoney {
  if (body[field] === undefined) {
    return { present: false };
  }
  return { present: true, value: parseNullableMoney(body[field], field) };
}

function parseNullableMoney(
  value: unknown,
  field: string,
): Prisma.Decimal | null {
  return value === null ? null : parseMoney(value, field);
}

function parseMoney(value: unknown, field: string): Prisma.Decimal {
  let decimal: Prisma.Decimal;
  if (value instanceof Prisma.Decimal && value.isFinite()) {
    decimal = value;
  } else if (
    typeof value === 'string' &&
    /^-?\d{1,8}(?:\.\d{1,4})?$/.test(value)
  ) {
    decimal = new Prisma.Decimal(value);
  } else {
    throw new BadRequestException(
      `${field} must be a decimal string with up to four places.`,
    );
  }

  if (!decimal.isFinite()) {
    throw new BadRequestException(`${field} must be a finite decimal.`);
  }
  if (decimal.isNegative()) {
    throw new BadRequestException(`${field} must not be negative.`);
  }
  if (
    decimal.decimalPlaces() > 4 ||
    decimal.greaterThan(MAX_DECIMAL_12_4)
  ) {
    throw new BadRequestException(
      `${field} must fit the Decimal(12,4) range.`,
    );
  }
  return decimal;
}

function validateTieredValues(
  feeType: FeeType | undefined,
  tierThreshold: Prisma.Decimal | null | undefined,
  tierHighValue: Prisma.Decimal | null | undefined,
): void {
  if (
    feeType === FeeType.Tiered &&
    (tierThreshold == null || tierHighValue == null)
  ) {
    throw new BadRequestException(
      'Tiered fee rules require tierThreshold and tierHighValue.',
    );
  }
}

function asRecord(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Request body must be an object.');
  }
  return input as Record<string, unknown>;
}
