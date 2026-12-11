import { Prisma } from '../../../generated/prisma/client';
import { roundFee, type FeeStrategy } from './fee-strategy';

export class TieredFeeStrategy implements FeeStrategy {
  calculate(
    amount: Prisma.Decimal,
    feeValue: Prisma.Decimal,
    _minFee?: Prisma.Decimal,
    tierThreshold?: Prisma.Decimal | null,
    tierHighValue?: Prisma.Decimal | null,
  ): Prisma.Decimal {
    if (tierThreshold == null || tierHighValue == null) {
      throw new Error(
        'Tiered fee requires both tierThreshold and tierHighValue',
      );
    }

    const fee = amount.lessThanOrEqualTo(tierThreshold)
      ? feeValue
      : tierHighValue;

    return roundFee(fee);
  }
}
