import { jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { BillerAdapterFactory } from '../billers/biller-adapter.factory';
import { PaymentService } from './payment.service';

describe('PaymentService', () => {
  const actor = {
    id: 17,
    accountType: 'Customer',
    verificationLevel: 'Basic',
    status: 'Active',
  } as AuthenticatedAccount;

  it('returns the original payment for a repeated idempotency key', async () => {
    const existing = {
      id: 54,
      inquiryId: 45,
      idempotencyKey: 'key-45',
      status: 'Completed',
      totalAmount: { toFixed: () => '352.50' },
      billerReference: 'E-45',
      wallet: { accountId: actor.id },
    };
    const findUnique = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue(existing);
    const prisma = {
      payment: { findUnique },
    } as unknown as PrismaService;
    const adapters = {
      forBiller: jest.fn(),
    } as unknown as BillerAdapterFactory;
    const service = new PaymentService(prisma, adapters);

    await expect(
      service.pay(actor, { inquiryId: 45, idempotencyKey: 'key-45' }),
    ).resolves.toMatchObject({
      id: 54,
      inquiryId: 45,
      status: 'Completed',
      totalAmount: '352.50',
      billerReference: 'E-45',
    });
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { idempotencyKey: 'key-45' } }),
    );
    expect(adapters.forBiller).not.toHaveBeenCalled();
  });

  it('rejects reusing an idempotency key for another inquiry', async () => {
    const findUnique = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({
        id: 54,
        inquiryId: 44,
        idempotencyKey: 'key-45',
        wallet: { accountId: actor.id },
      });
    const service = new PaymentService(
      { payment: { findUnique } } as unknown as PrismaService,
      { forBiller: jest.fn() } as unknown as BillerAdapterFactory,
    );

    await expect(
      service.pay(actor, { inquiryId: 45, idempotencyKey: 'key-45' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});