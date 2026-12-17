import { BadRequestException } from '@nestjs/common';
import { AccountType } from '../../generated/prisma/enums';

export type RegistrationAccountType =
  | typeof AccountType.Agent
  | typeof AccountType.Customer;

export interface RegisterAccountInput {
  name: string;
  email: string;
  phone: string;
  password: string;
  accountType: RegistrationAccountType;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface SupportAccountInput {
  name: string;
  email: string;
  phone: string;
  password: string;
}

export function parseSupportAccountInput(
  input: unknown,
): SupportAccountInput {
  const body = asRecord(input);
  const name = readString(body, 'name').normalize('NFC').trim();
  const email = normalizeEmail(readString(body, 'email'));
  const phone = normalizePhone(readString(body, 'phone'));
  const password = readString(body, 'password');

  if (name.length === 0 || name.length > 120) {
    throw new BadRequestException('name must be between 1 and 120 characters.');
  }
  validateEmail(email);
  if (password.length < 12 || password.length > 128) {
    throw new BadRequestException(
      'password must be between 12 and 128 characters.',
    );
  }

  return { name, email, phone, password };
}

export function parseRegisterAccountInput(
  input: unknown,
): RegisterAccountInput {
  const body = asRecord(input);
  const name = readString(body, 'name').normalize('NFC').trim();
  const email = normalizeEmail(readString(body, 'email'));
  const phone = normalizePhone(readString(body, 'phone'));
  const password = readString(body, 'password');
  const accountType = body['accountType'];

  if (name.length === 0 || name.length > 120) {
    throw new BadRequestException('name must be between 1 and 120 characters.');
  }

  validateEmail(email);

  if (password.length < 12 || password.length > 128) {
    throw new BadRequestException(
      'password must be between 12 and 128 characters.',
    );
  }

  if (
    accountType !== AccountType.Agent &&
    accountType !== AccountType.Customer
  ) {
    throw new BadRequestException('accountType must be Agent or Customer.');
  }

  return { name, email, phone, password, accountType };
}

export function parseLoginInput(input: unknown): LoginInput {
  const body = asRecord(input);
  const email = normalizeEmail(readString(body, 'email'));
  const password = readString(body, 'password');

  validateEmail(email);

  if (password.length === 0 || password.length > 128) {
    throw new BadRequestException(
      'password must be between 1 and 128 characters.',
    );
  }

  return { email, password };
}

function asRecord(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new BadRequestException('Request body must be an object.');
  }

  return input as Record<string, unknown>;
}

function readString(body: Record<string, unknown>, key: string): string {
  const value = body[key];

  if (typeof value !== 'string') {
    throw new BadRequestException(`${key} must be a string.`);
  }

  return value;
}

function normalizeEmail(value: string): string {
  return value.normalize('NFC').trim().toLowerCase();
}

function validateEmail(email: string): void {
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('email must be a valid email address.');
  }
}

function normalizePhone(value: string): string {
  const phone = value.trim().replace(/[\s()-]/g, '');

  if (!/^\+?\d{7,15}$/.test(phone)) {
    throw new BadRequestException('phone must contain 7 to 15 digits.');
  }

  return phone;
}
