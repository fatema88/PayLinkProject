import { BadRequestException } from '@nestjs/common';

export interface BillInquiryInput {
  serviceId: number;
  fields: Record<string, string>;
}

export function parseBillInquiryInput(input: unknown): BillInquiryInput {
  const body = asRecord(input);
  if (
    Object.keys(body).some((key) => key !== 'serviceId' && key !== 'fields')
  ) {
    throw new BadRequestException(
      'Only serviceId and fields are allowed in the request.',
    );
  }

  const serviceId = body['serviceId'];
  if (
    typeof serviceId !== 'number' ||
    !Number.isSafeInteger(serviceId) ||
    serviceId <= 0
  ) {
    throw new BadRequestException('serviceId must be a positive safe integer.');
  }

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

  return { serviceId, fields };
}

function asRecord(
  input: unknown,
  name = 'Request body',
): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException(`${name} must be an object.`);
  }
  return input as Record<string, unknown>;
}
