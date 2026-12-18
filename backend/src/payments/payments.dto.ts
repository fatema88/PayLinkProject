import { BadRequestException } from '@nestjs/common';

export interface CreatePaymentInput {
  billInquiryId: number;
  idempotencyKey: string;
  fields: Record<string, string>;
  customerAccountId?: number;
}

export interface CreateRefundRequestInput {
  reason: string;
}

export interface PaymentPaginationInput {
  page: number;
  limit: number;
}

const MAX_REFUND_REASON_LENGTH = 1000;

export function parseCreateRefundRequestInput(
  input: unknown,
): CreateRefundRequestInput {
  const body = asRecord(input, 'Request body');
  if (Object.keys(body).some((key) => key !== 'reason')) {
    throw new BadRequestException('Only reason is allowed.');
  }

  const reason = body['reason'];
  if (
    typeof reason !== 'string' ||
    reason.includes('\0') ||
    reason.trim().length === 0 ||
    reason.trim().length > MAX_REFUND_REASON_LENGTH
  ) {
    throw new BadRequestException(
      `reason must be a non-empty string of at most ${MAX_REFUND_REASON_LENGTH} characters.`,
    );
  }

  return { reason: reason.trim() };
}

export function parseCreatePaymentInput(input: unknown): CreatePaymentInput {
  const body = asRecord(input, 'Request body');
  if (
    Object.keys(body).some(
      (key) =>
        key !== 'billInquiryId' &&
        key !== 'idempotencyKey' &&
        key !== 'fields' &&
        key !== 'customerAccountId',
    )
  ) {
    throw new BadRequestException(
      'Only billInquiryId, idempotencyKey, fields, and customerAccountId are allowed.',
    );
  }

  const billInquiryId = body['billInquiryId'];
  if (
    typeof billInquiryId !== 'number' ||
    !Number.isSafeInteger(billInquiryId) ||
    billInquiryId <= 0
  ) {
    throw new BadRequestException(
      'billInquiryId must be a positive safe integer.',
    );
  }

  const idempotencyKey = body['idempotencyKey'];
  if (
    typeof idempotencyKey !== 'string' ||
    idempotencyKey.trim().length === 0 ||
    idempotencyKey.length > 128 ||
    idempotencyKey.includes('\0')
  ) {
    throw new BadRequestException(
      'idempotencyKey must be a non-empty string of at most 128 characters.',
    );
  }

  const customerAccountId =
    body['customerAccountId'] === undefined
      ? undefined
      : parsePositiveInteger(body['customerAccountId'], 'customerAccountId');

  const rawFields = asRecord(body['fields'], 'fields');
  const entries = Object.entries(rawFields);
  if (entries.length === 0) {
    throw new BadRequestException('fields must be a non-empty object.');
  }

  const fields: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const [fieldName, value] of entries) {
    if (fieldName.length === 0 || typeof value !== 'string') {
      throw new BadRequestException(
        'fields must contain named fields with string values.',
      );
    }
    fields[fieldName] = value;
  }

  return {
    billInquiryId,
    idempotencyKey,
    fields,
    ...(customerAccountId === undefined ? {} : { customerAccountId }),
  };
}

function parsePositiveInteger(value: unknown, name: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new BadRequestException(`${name} must be a positive safe integer.`);
  }
  return value;
}

export function parsePaymentId(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new BadRequestException('paymentId must be a positive safe integer.');
  }

  const paymentId = Number(value);
  if (!Number.isSafeInteger(paymentId)) {
    throw new BadRequestException('paymentId must be a positive safe integer.');
  }

  return paymentId;
}

export function parsePaymentPagination(
  page?: string,
  limit?: string,
): PaymentPaginationInput {
  return {
    page: parseQueryInteger(page, 1, 'page'),
    limit: parseQueryInteger(limit, 20, 'limit', 100),
  };
}

function asRecord(
  input: unknown,
  name: string,
): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException(`${name} must be an object.`);
  }
  return input as Record<string, unknown>;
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

  if (!/^[1-9]\d*$/.test(value)) {
    throw new BadRequestException(`${name} must be a positive integer.`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    throw new BadRequestException(
      `${name} must be a safe integer no greater than ${maximum}.`,
    );
  }

  return parsed;
}
