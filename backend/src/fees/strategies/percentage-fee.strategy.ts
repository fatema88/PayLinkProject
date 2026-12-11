import type { Prisma } from '../../../generated/prisma/client';
import { roundFee, type FeeStrategy } from './fee-strategy';

// Pattern: Strategy, because percentage fees encapsulate their own fee calculation rules.
export class PercentageFeeStrategy implements FeeStrategy {
  calculate(
    amount: Prisma.Decimal,
    feeValue: Prisma.Decimal,
    minFee?: Prisma.Decimal,
  ): Prisma.Decimal {
    const percentageFee = amount.mul(feeValue).div(100);
    const fee =
      minFee && percentageFee.lessThan(minFee) ? minFee : percentageFee;

    return roundFee(fee);
  }
}
