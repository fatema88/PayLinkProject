import { ConflictException, Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

export interface AdminProvisioningInput {
  name: string;
  email: string;
  phone: string;
  password: string;
}

export type AdminProvisioningResult = 'created' | 'already-exists';

@Injectable()
export class AdminProvisioningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async provision(
    input: AdminProvisioningInput,
  ): Promise<AdminProvisioningResult> {
    const accountInput = validateAdminProvisioningInput(input);
    const existing = await this.findByEmail(accountInput.email);

    if (existing) {
      await assertExistingAccountCanBePreserved(
        existing,
        accountInput.password,
        this.passwordHasher,
      );
      return 'already-exists';
    }

    const passwordHash = await this.passwordHasher.hash(accountInput.password);

    try {
      await this.prisma.account.create({
        data: {
          name: accountInput.name,
          email: accountInput.email,
          phone: accountInput.phone,
          passwordHash,
          accountType: AccountType.Admin,
          verificationLevel: VerificationLevel.Verified,
          status: AccountStatus.Active,
        },
        select: { id: true },
      });
      return 'created';
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      const concurrentAccount = await this.findByEmail(accountInput.email);
      if (concurrentAccount) {
        await assertExistingAccountCanBePreserved(
          concurrentAccount,
          accountInput.password,
          this.passwordHasher,
        );
        return 'already-exists';
      }

      throw new ConflictException(
        'The configured Admin phone number is already assigned to another account.',
      );
    }
  }

  private findByEmail(email: string) {
    return this.prisma.account.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { accountType: true, status: true, passwordHash: true },
    });
  }
}

function validateAdminProvisioningInput(
  input: AdminProvisioningInput,
): AdminProvisioningInput {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim().replace(/[\s()-]/g, '');

  if (name.length === 0 || name.length > 120) {
    throw new ConflictException(
      'PAYLINK_ADMIN_NAME must be between 1 and 120 characters.',
    );
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ConflictException('PAYLINK_ADMIN_EMAIL must be a valid email address.');
  }
  if (!/^\+?\d{7,15}$/.test(phone)) {
    throw new ConflictException(
      'PAYLINK_ADMIN_PHONE must contain 7 to 15 digits.',
    );
  }
  if (input.password.length < 12 || input.password.length > 128) {
    throw new ConflictException(
      'PAYLINK_ADMIN_PASSWORD must be between 12 and 128 characters.',
    );
  }

  return { name, email, phone, password: input.password };
}

async function assertExistingAccountCanBePreserved(
  account: {
    accountType: AccountType;
    status: AccountStatus;
    passwordHash: string;
  },
  password: string,
  passwordHasher: PasswordHasher,
): Promise<void> {
  if (account.accountType !== AccountType.Admin) {
    throw new ConflictException(
      'The configured Admin email already belongs to a non-Admin account; no changes were made.',
    );
  }
  if (account.status !== AccountStatus.Active) {
    throw new ConflictException(
      'The configured Admin account is not active; no changes were made.',
    );
  }
  if (!(await passwordHasher.verify(password, account.passwordHash))) {
    throw new ConflictException(
      'The configured password does not match the existing active Admin; no changes were made.',
    );
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}
