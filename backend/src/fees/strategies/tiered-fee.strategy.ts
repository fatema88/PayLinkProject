import { Prisma } from '../../../generated/prisma/client';
import { roundFee, type FeeStrategy } from './fee-strategy';

const TIER_LIMIT = new Prisma.Decimal('200.00');
const LOWER_TIER_FEE = new Prisma.Decimal('2.00');
const UPPER_TIER_FEE = new Prisma.Decimal('4.00');

export class TieredFeeStrategy implements FeeStrategy {
  calculate(
    amount: Prisma.Decimal,
    _feeValue: Prisma.Decimal,
    _minFee?: Prisma.Decimal,
  ): Prisma.Decimal {
    const fee = amount.lessThanOrEqualTo(TIER_LIMIT)
      ? LOWER_TIER_FEE
      : UPPER_TIER_FEE;

    return roundFee(fee);
  }
}
