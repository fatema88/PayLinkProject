import { BadRequestException } from '@nestjs/common';
import { PaymentMethod } from '../../generated/prisma/enums';

export type SimulatedCardResult = 'Approved' | 'Declined';

export interface CreateTopUpInput {
  amount: string;
  paymentMethod: PaymentMethod;
  customerAccountId?: number;
  simulatedCardResult: SimulatedCardResult;
}

export interface PaginationInput {
  page: number;
  limit: number;
}

export function parseCreateTopUpInput(input: unknown): CreateTopUpInput {
  const body = asRecord(input);
  const amount = parseAmount(body['amount']);
  const paymentMethod = body['paymentMethod'];

  if (
    paymentMethod !== PaymentMethod.SimulatedCard &&
    paymentMethod !== PaymentMethod.AgentCash
  ) {
    throw new BadRequestException(
      'paymentMethod must be SimulatedCard or AgentCash.',
    );
  }

  const customerAccountId =
    body['customerAccountId'] === undefined
      ? undefined
      : parsePositiveInteger(body['customerAccountId'], 'customerAccountId');

  if (paymentMethod === PaymentMethod.AgentCash && customerAccountId === undefined) {
    throw new BadRequestException(
      'customerAccountId is required for AgentCash top-ups.',
    );
  }

  if (
    paymentMethod === PaymentMethod.SimulatedCard &&
    customerAccountId !== undefined
  ) {
    throw new BadRequestException(
      'customerAccountId is not allowed for SimulatedCard top-ups.',
    );
  }

  const simulatedCardResult = body['simulatedCardResult'] ?? 'Approved';
  if (
    simulatedCardResult !== 'Approved' &&
    simulatedCardResult !== 'Declined'
  ) {
    throw new BadRequestException(
      'simulatedCardResult must be Approved or Declined.',
    );
  }

  if (
    paymentMethod === PaymentMethod.AgentCash &&
    body['simulatedCardResult'] !== undefined
  ) {
    throw new BadRequestException(
      'simulatedCardResult is only allowed for SimulatedCard top-ups.',
    );
  }

  return {
    amount,
    paymentMethod,
    customerAccountId,
    simulatedCardResult,
  };
}

export function parsePaginationInput(
  page?: string,
  limit?: string,
): PaginationInput {
  return {
    page: parseQueryInteger(page, 1, 'page'),
    limit: parseQueryInteger(limit, 20, 'limit', 100),
  };
}

export function parseTopUpId(value: string): number {
  return parsePositiveInteger(value, 'topUpId');
}

function parseAmount(value: unknown): string {
  const raw =
    typeof value === 'string'
      ? value.trim()
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : '';
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);

  if (!match) {
    throw new BadRequestException(
      'amount must be a positive number with up to two decimal places.',
    );
  }

  const whole = BigInt(match[1]).toString();
  const fraction = (match[2] ?? '').padEnd(2, '0');

  if (whole.length > 10 || (whole === '0' && fraction === '00')) {
    throw new BadRequestException(
      'amount must be greater than zero and no more than 9999999999.99.',
    );
  }

  return `${whole}.${fraction}`;
}

function parsePositiveInteger(value: unknown, name: string): number {
  const raw =
    typeof value === 'number' && Number.isSafeInteger(value)
      ? String(value)
      : typeof value === 'string'
        ? value
        : '';

  if (!/^[1-9]\d*$/.test(raw)) {
    throw new BadRequestException(`${name} must be a positive integer.`);
  }

  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    throw new BadRequestException(`${name} must be a safe integer.`);
  }

  return parsed;
}

function parseQueryInteger(
  value: string | undefined,
  defaultValue: number,
  name: string,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (value === undefined) {
    return defaultValue;
  }

  const parsed = parsePositiveInteger(value, name);
  if (parsed > maximum) {
    throw new BadRequestException(`${name} must be no greater than ${maximum}.`);
  }

  return parsed;
}

function asRecord(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Request body must be an object.');
  }

  return input as Record<string, unknown>;
}
