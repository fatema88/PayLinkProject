import { jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import { BillerCallbackService } from './biller-callback.service';

describe('BillerCallbackService', () => {
  it('ignores a duplicate TopUpNet event without applying payment changes twice', async () => {
    const callbackFindUnique = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ id: 8, externalEventId: 'TN-EVENT-8' });
    const paymentUpdate = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({});
    const callbackCreate = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({});
    const transaction = {
      billerCallback: {
        findUnique: callbackFindUnique,
        create: callbackCreate,
      },
      payment: { update: paymentUpdate },
    };
    const prisma = {
      $transaction: jest
        .fn<(...args: unknown[]) => Promise<unknown>>()
        .mockImplementation(async (operation) =>
          (operation as (tx: typeof transaction) => Promise<unknown>)(transaction),
        ),
    } as unknown as PrismaService;
    const service = new BillerCallbackService(prisma);

    await expect(
      service.processTopUpNet({
        eventId: 'TN-EVENT-8',
        reference: 'TN-REF-8',
        status: 'success',
      }),
    ).resolves.toEqual({ received: true, duplicate: true });
    expect(callbackCreate).not.toHaveBeenCalled();
    expect(paymentUpdate).not.toHaveBeenCalled();
  });
});