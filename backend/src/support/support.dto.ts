import { BadRequestException } from '@nestjs/common';

const MAX_SUBJECT_LENGTH = 160;
const MAX_MESSAGE_LENGTH = 5_000;

export interface CreateSupportTicketInput {
  subject: string;
  message: string;
}

export function parseCreateSupportTicketInput(
  body: unknown,
): CreateSupportTicketInput {
  const record = asRecord(body);
  const subject = readText(record['subject'], 'subject', MAX_SUBJECT_LENGTH);
  const message = readText(record['message'], 'message', MAX_MESSAGE_LENGTH);
  return { subject, message };
}

export function parseSupportMessageInput(body: unknown): { message: string } {
  const record = asRecord(body);
  return {
    message: readText(record['message'], 'message', MAX_MESSAGE_LENGTH),
  };
}

function readText(
  value: unknown,
  field: string,
  maximumLength: number,
): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be a string.`);
  }
  const text = value.trim();
  if (!text || text.length > maximumLength) {
    throw new BadRequestException(
      `${field} must be between 1 and ${maximumLength} characters.`,
    );
  }
  return text;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Request body must be an object.');
  }
  return value as Record<string, unknown>;
}
