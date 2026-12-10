import { Prisma } from '../../../generated/prisma/client';
import { PercentageFeeStrategy } from './percentage-fee.strategy';

describe('PercentageFeeStrategy', () => {
  it('calculates the configured percentage using Decimal arithmetic', () => {
    const strategy = new PercentageFeeStrategy();

    expect(
      strategy
        .calculate(new Prisma.Decimal('150.00'), new Prisma.Decimal('1.5'))
        .toFixed(2),
    ).toBe('2.25');
  });

  it('applies the configured minimum fee when the percentage is lower', () => {
    const strategy = new PercentageFeeStrategy();

    expect(
      strategy
        .calculate(
          new Prisma.Decimal('20.00'),
          new Prisma.Decimal('1.5'),
          new Prisma.Decimal('1.00'),
        )
        .toFixed(2),
    ).toBe('1.00');
  });

  it('uses the percentage result when it is above the minimum fee', () => {
    const strategy = new PercentageFeeStrategy();

    expect(
      strategy
        .calculate(
          new Prisma.Decimal('200.00'),
          new Prisma.Decimal('1.5'),
          new Prisma.Decimal('1.00'),
        )
        .toFixed(2),
    ).toBe('3.00');
  });
});
