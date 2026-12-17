import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

type AsyncMock<T> = jest.Mock<(...args: unknown[]) => Promise<T>>;
type SyncMock<T> = jest.Mock<(...args: unknown[]) => T>;
type TransactionMock = {
  account: { create: AsyncMock<unknown> };
  auditRecord: { create: AsyncMock<unknown> };
};

describe('AuthService', () => {
  let service: AuthService;
  let transaction: TransactionMock;
  let prisma: {
    account: {
      create: AsyncMock<unknown>;
      findUnique: AsyncMock<unknown>;
      update: AsyncMock<unknown>;
    };
    $transaction: (
      callback: (transaction: TransactionMock) => Promise<unknown>,
    ) => Promise<unknown>;
  };
  let passwordHasher: {
    hash: AsyncMock<string>;
    verify: AsyncMock<boolean>;
    needsRehash: SyncMock<boolean>;
  };
  let tokenService: {
    issue: AsyncMock<{ accessToken: string; expiresIn: number }>;
  };

  const account = {
    id: 7,
    name: 'Alaa',
    email: 'alaa@example.com',
    phone: '+201012345678',
    accountType: AccountType.Customer,
    verificationLevel: VerificationLevel.Basic,
    status: AccountStatus.Active,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: { id: 12, currency: 'EGP' },
  };

  beforeEach(async () => {
    transaction = {
      account: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      auditRecord: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
    };
    prisma = {
      account: {
        create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      $transaction: async (callback) => callback(transaction),
    };
    passwordHasher = {
      hash: jest
        .fn<(...args: unknown[]) => Promise<string>>()
        .mockResolvedValue('stored-hash'),
      verify: jest.fn<(...args: unknown[]) => Promise<boolean>>(),
      needsRehash: jest
        .fn<(...args: unknown[]) => boolean>()
        .mockReturnValue(false),
    };
    tokenService = {
      issue: jest
        .fn<
          (...args: unknown[]) => Promise<{
            accessToken: string;
            expiresIn: number;
          }>
        >()
        .mockResolvedValue({
          accessToken: 'signed-access-token',
          expiresIn: 900,
        }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: PasswordHasher, useValue: passwordHasher },
        { provide: TokenService, useValue: tokenService },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it('creates a basic customer and an empty EGP wallet', async () => {
    prisma.account.create.mockResolvedValue(account);

    await expect(
      service.register({
        name: ' Alaa ',
        email: 'ALAA@example.com',
        phone: '+20 10-1234-5678',
        password: 'a-strong-password',
        accountType: 'Customer',
      }),
    ).resolves.toEqual(account);

    expect(prisma.account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Alaa',
          email: 'alaa@example.com',
          phone: '+201012345678',
          verificationLevel: VerificationLevel.Basic,
          status: AccountStatus.Active,
          wallet: { create: { currency: 'EGP' } },
        }),
      }),
    );
  });

  it('creates an agent profile only for agent registrations', async () => {
    prisma.account.create.mockResolvedValue({
      ...account,
      accountType: AccountType.Agent,
    });

    await service.register({
      name: 'Agent',
      email: 'agent@example.com',
      phone: '+201012345679',
      password: 'a-strong-password',
      accountType: 'Agent',
    });

    expect(prisma.account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountType: AccountType.Agent,
          agent: { create: {} },
        }),
      }),
    );
  });

  it('rejects attempts to register a privileged account type', async () => {
    await expect(
      service.register({
        name: 'Admin',
        email: 'admin@example.com',
        phone: '+201012345680',
        password: 'a-strong-password',
        accountType: 'Admin',
      }),
    ).rejects.toThrow('accountType must be Agent or Customer.');

    expect(prisma.account.create).not.toHaveBeenCalled();
  });

  it('allows only an Admin to create a hashed Support account and audits it', async () => {
    const admin = {
      ...account,
      accountType: AccountType.Admin,
      wallet: null,
    };
    const createdSupport = {
      ...account,
      id: 8,
      name: 'Support Agent',
      email: 'support@example.com',
      phone: '+201012345679',
      accountType: AccountType.Support,
      wallet: null,
    };
    transaction.account.create.mockResolvedValue(createdSupport);
    transaction.auditRecord.create.mockResolvedValue({ id: 1 });

    await expect(
      service.createSupportAccount(admin, {
        name: ' Support Agent ',
        email: 'SUPPORT@example.com',
        phone: '+20 10-1234-5679',
        password: 'a-temporary-password',
      }),
    ).resolves.toEqual(createdSupport);

    expect(passwordHasher.hash).toHaveBeenCalledWith('a-temporary-password');
    expect(transaction.account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'support@example.com',
          phone: '+201012345679',
          passwordHash: 'stored-hash',
          accountType: AccountType.Support,
          status: AccountStatus.Active,
        }),
      }),
    );
    expect(transaction.auditRecord.create).toHaveBeenCalledWith({
      data: {
        actorAccountId: admin.id,
        action: 'SUPPORT_ACCOUNT_CREATED',
        entityType: 'Account',
        entityId: createdSupport.id,
        reason: 'support_account_created',
        details: { email: createdSupport.email },
      },
    });
  });

  it('rejects non-Admin creation of Support accounts before hashing', async () => {
    await expect(
      service.createSupportAccount(account, {
        name: 'Support Agent',
        email: 'support@example.com',
        phone: '+201012345679',
        password: 'a-temporary-password',
      }),
    ).rejects.toThrow('Only admins can create Support accounts.');

    expect(passwordHasher.hash).not.toHaveBeenCalled();
    expect(transaction.account.create).not.toHaveBeenCalled();
  });

  it('returns a conflict when an email or phone is already registered', async () => {
    prisma.account.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.register({
        name: 'Alaa',
        email: 'alaa@example.com',
        phone: '+201012345678',
        password: 'a-strong-password',
        accountType: 'Customer',
      }),
    ).rejects.toThrow(
      'An account with this email or phone already exists.',
    );
  });

  it('returns a bearer access token after valid login', async () => {
    prisma.account.findUnique.mockResolvedValue({
      ...account,
      passwordHash: 'stored-hash',
    });
    passwordHasher.verify.mockResolvedValue(true);

    await expect(
      service.login({
        email: 'ALAA@example.com',
        password: 'a-strong-password',
      }),
    ).resolves.toEqual({
      accessToken: 'signed-access-token',
      tokenType: 'Bearer',
      expiresIn: 900,
      account,
    });

    expect(tokenService.issue).toHaveBeenCalledWith('7', {
      method: 'password',
    });
  });

  it('does not disclose whether an unknown email exists', async () => {
    prisma.account.findUnique.mockResolvedValue(null);
    passwordHasher.verify.mockResolvedValue(false);

    await expect(
      service.login({
        email: 'missing@example.com',
        password: 'a-strong-password',
      }),
    ).rejects.toThrow('Invalid email or password.');

    expect(passwordHasher.verify).toHaveBeenCalledWith(
      'a-strong-password',
      null,
    );
    expect(tokenService.issue).not.toHaveBeenCalled();
  });

  it('rejects malformed or inactive account ids from access tokens', async () => {
    await expect(service.findActiveAccount('invalid')).resolves.toBeNull();
    expect(prisma.account.findUnique).not.toHaveBeenCalled();

    prisma.account.findUnique.mockResolvedValue({
      ...account,
      status: AccountStatus.Blocked,
    });

    await expect(service.findActiveAccount('7')).resolves.toBeNull();
  });
});
