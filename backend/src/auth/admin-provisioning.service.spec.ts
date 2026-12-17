import { jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import {
  AccountStatus,
  AccountType,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AdminProvisioningService } from './admin-provisioning.service';

const testPassword = 'not-a-real-password-for-tests';

describe('AdminProvisioningService', () => {
  let prisma: {
    account: {
      findFirst: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
      create: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
    };
  };
  let passwordHasher: {
    hash: jest.Mock<(...args: unknown[]) => Promise<string>>;
    verify: jest.Mock<(...args: unknown[]) => Promise<boolean>>;
  };
  let service: AdminProvisioningService;

  beforeEach(() => {
    prisma = {
      account: {
        findFirst: jest
          .fn<(...args: unknown[]) => Promise<unknown>>()
          .mockResolvedValue(null),
        create: jest
          .fn<(...args: unknown[]) => Promise<unknown>>()
          .mockResolvedValue({ id: 1 }),
      },
    };
    passwordHasher = {
      hash: jest
        .fn<(...args: unknown[]) => Promise<string>>()
        .mockResolvedValue('hashed-test-password'),
      verify: jest
        .fn<(...args: unknown[]) => Promise<boolean>>()
        .mockResolvedValue(true),
    };
    service = new AdminProvisioningService(
      prisma as unknown as PrismaService,
      passwordHasher as unknown as PasswordHasher,
    );
  });

  it('creates an Admin using the existing password hasher', async () => {
    await expect(service.provision(validInput())).resolves.toBe('created');

    expect(passwordHasher.hash).toHaveBeenCalledWith(testPassword);
    expect(prisma.account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'admin@paylink.local',
          passwordHash: 'hashed-test-password',
          accountType: AccountType.Admin,
          status: AccountStatus.Active,
        }),
        select: { id: true },
      }),
    );
  });

  it('does not modify an existing active Admin when credentials match', async () => {
    prisma.account.findFirst.mockResolvedValue(existingAdmin());

    await expect(service.provision(validInput())).resolves.toBe(
      'already-exists',
    );

    expect(prisma.account.create).not.toHaveBeenCalled();
    expect(passwordHasher.hash).not.toHaveBeenCalled();
    expect(passwordHasher.verify).toHaveBeenCalledWith(
      testPassword,
      'existing-password-hash',
    );
  });

  it('rejects mismatched credentials for an existing Admin without changing it', async () => {
    prisma.account.findFirst.mockResolvedValue(existingAdmin());
    passwordHasher.verify.mockResolvedValue(false);

    await expect(service.provision(validInput())).rejects.toThrow(
      'does not match the existing active Admin',
    );

    expect(prisma.account.create).not.toHaveBeenCalled();
    expect(passwordHasher.hash).not.toHaveBeenCalled();
  });

  it('rejects an email owned by a non-Admin without changing the account', async () => {
    prisma.account.findFirst.mockResolvedValue({
      accountType: AccountType.Customer,
      status: AccountStatus.Active,
      passwordHash: 'existing-password-hash',
    });

    await expect(service.provision(validInput())).rejects.toThrow(
      'already belongs to a non-Admin account',
    );

    expect(prisma.account.create).not.toHaveBeenCalled();
    expect(passwordHasher.hash).not.toHaveBeenCalled();
  });

  it('rejects a blocked Admin without changing the account', async () => {
    prisma.account.findFirst.mockResolvedValue({
      accountType: AccountType.Admin,
      status: AccountStatus.Blocked,
      passwordHash: 'existing-password-hash',
    });

    await expect(service.provision(validInput())).rejects.toThrow(
      'account is not active',
    );

    expect(prisma.account.create).not.toHaveBeenCalled();
    expect(passwordHasher.hash).not.toHaveBeenCalled();
  });

  it('handles concurrent seed runs without modifying the winning Admin', async () => {
    prisma.account.create.mockRejectedValue({ code: 'P2002' });
    prisma.account.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingAdmin());

    await expect(service.provision(validInput())).resolves.toBe(
      'already-exists',
    );
  });

  it('reports a phone conflict without changing another account', async () => {
    prisma.account.create.mockRejectedValue({ code: 'P2002' });

    await expect(service.provision(validInput())).rejects.toThrow(
      'phone number is already assigned',
    );
  });

  it('rejects invalid credentials without writing or hashing', async () => {
    await expect(
      service.provision({ ...validInput(), password: 'short' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.account.create).not.toHaveBeenCalled();
    expect(passwordHasher.hash).not.toHaveBeenCalled();
  });
});

function validInput() {
  return {
    name: 'PayLink Admin',
    email: ' ADMIN@PAYLINK.LOCAL ',
    phone: '+20 (10) 1234-5678',
    password: testPassword,
  };
}

function existingAdmin() {
  return {
    accountType: AccountType.Admin,
    status: AccountStatus.Active,
    passwordHash: 'existing-password-hash',
  };
}
