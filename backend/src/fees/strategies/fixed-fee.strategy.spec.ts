import { Prisma } from '../../../generated/prisma/client';
import { FixedFeeStrategy } from './fixed-fee.strategy';

describe('FixedFeeStrategy', () => {
  it('returns the configured fixed fee as a two-decimal Decimal', () => {
    const strategy = new FixedFeeStrategy();

    expect(
      strategy
        .calculate(new Prisma.Decimal('100.00'), new Prisma.Decimal('2.5'))
        .toFixed(2),
    ).toBe('2.50');
  });
});
