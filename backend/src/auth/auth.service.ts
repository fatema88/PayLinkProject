import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  parseLoginInput,
  parseRegisterAccountInput,
  parseSupportAccountInput,
} from './auth.dto';
import type {
  AuthenticatedAccount,
  LoginResponse,
} from './auth.types';

const ACCOUNT_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  accountType: true,
  verificationLevel: true,
  status: true,
  createdAt: true,
  wallet: {
    select: {
      id: true,
      currency: true,
    },
  },
} as const satisfies Prisma.AccountSelect;

const ACCOUNT_WITH_PASSWORD_SELECT = {
  ...ACCOUNT_SELECT,
  passwordHash: true,
} as const satisfies Prisma.AccountSelect;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
  ) {}

  async register(input: unknown): Promise<AuthenticatedAccount> {
    const accountInput = parseRegisterAccountInput(input);
    const passwordHash = await this.passwordHasher.hash(
      accountInput.password,
    );

    try {
      return await this.prisma.account.create({
        data: {
          name: accountInput.name,
          email: accountInput.email,
          phone: accountInput.phone,
          passwordHash,
          accountType: accountInput.accountType,
          verificationLevel: VerificationLevel.Basic,
          status: AccountStatus.Active,
          wallet: {
            create: {
              currency: 'EGP',
            },
          },
          ...(accountInput.accountType === AccountType.Agent
            ? { agent: { create: {} } }
            : {}),
        },
        select: ACCOUNT_SELECT,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'An account with this email or phone already exists.',
        );
      }

      throw error;
    }
  }

  async createSupportAccount(
    actor: AuthenticatedAccount,
    input: unknown,
  ): Promise<AuthenticatedAccount> {
    if (actor.accountType !== AccountType.Admin) {
      throw new ForbiddenException('Only admins can create Support accounts.');
    }

    const accountInput = parseSupportAccountInput(input);
    const passwordHash = await this.passwordHasher.hash(accountInput.password);

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const account = await transaction.account.create({
          data: {
            name: accountInput.name,
            email: accountInput.email,
            phone: accountInput.phone,
            passwordHash,
            accountType: AccountType.Support,
            verificationLevel: VerificationLevel.Basic,
            status: AccountStatus.Active,
          },
          select: ACCOUNT_SELECT,
        });
        await transaction.auditRecord.create({
          data: {
            actorAccountId: actor.id,
            action: 'SUPPORT_ACCOUNT_CREATED',
            entityType: 'Account',
            entityId: account.id,
            reason: 'support_account_created',
            details: { email: account.email },
          },
        });
        return account;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'An account with this email or phone already exists.',
        );
      }
      throw error;
    }
  }

  async login(input: unknown): Promise<LoginResponse> {
    const credentials = parseLoginInput(input);
    const account = await this.prisma.account.findUnique({
      where: { email: credentials.email },
      select: ACCOUNT_WITH_PASSWORD_SELECT,
    });

    const passwordIsValid = await this.passwordHasher.verify(
      credentials.password,
      account?.passwordHash ?? null,
    );

    if (
      !account ||
      !passwordIsValid ||
      account.status !== AccountStatus.Active
    ) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (this.passwordHasher.needsRehash(account.passwordHash)) {
      const passwordHash = await this.passwordHasher.hash(
        credentials.password,
      );
      await this.prisma.account.update({
        where: { id: account.id },
        data: { passwordHash },
      });
    }

    const token = await this.tokenService.issue(String(account.id), {
      method: 'password',
    });

    return {
      accessToken: token.accessToken,
      tokenType: 'Bearer',
      expiresIn: token.expiresIn,
      account: {
        id: account.id,
        name: account.name,
        email: account.email,
        phone: account.phone,
        accountType: account.accountType,
        verificationLevel: account.verificationLevel,
        status: account.status,
        createdAt: account.createdAt,
        wallet: account.wallet,
      },
    };
  }

  async findActiveAccount(id: string): Promise<AuthenticatedAccount | null> {
    if (!/^[1-9]\d*$/.test(id)) {
      return null;
    }

    const accountId = Number(id);
    if (!Number.isSafeInteger(accountId)) {
      return null;
    }

    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: ACCOUNT_SELECT,
    });

    return account?.status === AccountStatus.Active ? account : null;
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
