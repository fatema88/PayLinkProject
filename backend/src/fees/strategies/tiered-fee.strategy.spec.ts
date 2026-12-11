import { Prisma } from '../../../generated/prisma/client';
import { TieredFeeStrategy } from './tiered-fee.strategy';

describe('TieredFeeStrategy', () => {
  const strategy = new TieredFeeStrategy();

  it.each([
    ['150.00', '2.00'],
    ['200.00', '2.00'],
    ['200.01', '4.00'],
    ['1000.00', '4.00'],
  ])('calculates the tiered fee for amount %s', (amount, expectedFee) => {
    expect(
      strategy
        .calculate(
          new Prisma.Decimal(amount),
          new Prisma.Decimal('2'),
          undefined,
          new Prisma.Decimal('200'),
          new Prisma.Decimal('4'),
        )
        .toFixed(2),
    ).toBe(expectedFee);
  });
});
