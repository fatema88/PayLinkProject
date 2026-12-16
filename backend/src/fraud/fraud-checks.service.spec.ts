import { AccountStatus } from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';
import {
  FraudChecksService,
  type FraudCheckContext,
} from './fraud-checks.service';

describe('FraudChecksService', () => {
  let service: FraudChecksService;
  const now = new Date('2026-12-17T12:00:00.000Z');

  function context(
    overrides: Partial<FraudCheckContext> = {},
  ): FraudCheckContext {
    return {
      accountStatus: AccountStatus.Active,
      temporarilyBlockedUntil: null,
      now,
      billAmount: new Prisma.Decimal('500.00'),
      totalAmount: new Prisma.Decimal('502.50'),
      availableBalance: new Prisma.Decimal('1000.00'),
      dailyTotal: new Prisma.Decimal('0.00'),
      dailyLimit: new Prisma.Decimal('5000.00'),
      minimumPayment: new Prisma.Decimal('5.00'),
      maximumPayment: new Prisma.Decimal('10000.00'),
      attemptsInLastMinute: 0,
      ...overrides,
    };
  }

  beforeEach(() => {
    service = new FraudChecksService();
  });

  it('allows payments at configured amount, daily, and balance boundaries', () => {
    expect(
      service.evaluate(
        context({
          billAmount: new Prisma.Decimal('5.00'),
          totalAmount: new Prisma.Decimal('5.00'),
          dailyTotal: new Prisma.Decimal('4995.00'),
          availableBalance: new Prisma.Decimal('5.00'),
        }),
      ),
    ).toBeNull();
  });

  it.each([
    ['blocked account', { accountStatus: AccountStatus.Blocked }],
    [
      'temporary account block',
      { temporarilyBlockedUntil: new Date(now.getTime() + 1) },
    ],
    ['minimum amount', { billAmount: new Prisma.Decimal('4.99') }],
    ['maximum amount', { billAmount: new Prisma.Decimal('10000.01') }],
    ['daily limit', { dailyTotal: new Prisma.Decimal('4497.51') }],
    ['insufficient funds', { availableBalance: new Prisma.Decimal('502.49') }],
  ])('rejects a payment that violates the %s rule', (_label, overrides) => {
    expect(service.evaluate(context(overrides))).toMatchObject({
      reason: expect.any(String),
    });
  });

  it('blocks the sixth attempt within 60 seconds for ten minutes', () => {
    const result = service.evaluate(context({ attemptsInLastMinute: 5 }));

    expect(result?.blockUntil).toEqual(new Date(now.getTime() + 10 * 60_000));
    expect(result?.reason).toContain('More than 5 payment attempts');
  });

  it('does not count the current payment twice at the velocity boundary', () => {
    expect(service.evaluate(context({ attemptsInLastMinute: 4 }))).toBeNull();
  });
});
