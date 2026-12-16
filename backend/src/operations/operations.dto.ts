import { BadRequestException } from '@nestjs/common';

export interface SettlementInput {
  providerName: string;
  fileName: string;
  settlementDate: string;
  rows: Array<Record<string, unknown>>;
}

export function parseSettlementInput(input: unknown): SettlementInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('Settlement body must be an object.');
  }
  const body = input as Record<string, unknown>;
  const providerName =
    typeof body['providerName'] === 'string' ? body['providerName'].trim() : '';
  const fileName =
    typeof body['fileName'] === 'string' ? body['fileName'].trim() : '';
  const settlementDate =
    typeof body['settlementDate'] === 'string'
      ? body['settlementDate'].trim()
      : '';
  if (!providerName || !fileName) {
    throw new BadRequestException(
      'providerName and fileName are required and must not be empty.',
    );
  }
  if (!Array.isArray(body['rows']) || body['rows'].length === 0) {
    throw new BadRequestException('rows must be a non-empty array.');
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(settlementDate) ||
    !isValidCalendarDate(settlementDate)
  ) {
    throw new BadRequestException('settlementDate must be a valid YYYY-MM-DD date.');
  }
  if (
    body['rows'].some(
      (row) => !row || typeof row !== 'object' || Array.isArray(row),
    )
  ) {
    throw new BadRequestException('Every settlement row must be an object.');
  }
  return {
    providerName,
    fileName,
    settlementDate,
    rows: body['rows'] as Array<Record<string, unknown>>,
  };
}

function isValidCalendarDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseAccountStatusInput(input: unknown): 'Active' | 'Blocked' {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new BadRequestException('Request body must be an object.');
  }
  const status = (input as Record<string, unknown>)['status'];
  if (status !== 'Active' && status !== 'Blocked') {
    throw new BadRequestException('status must be Active or Blocked.');
  }
  return status;
}
