import type { Prisma } from '../../../generated/prisma/client';
import { Prisma as PrismaRuntime } from '../../../generated/prisma/client';
import type { FeeStrategy } from './fee-strategy';

export class TieredFeeStrategy implements FeeStrategy {
  calculate(
    amount: Prisma.Decimal,
    _feeValue: Prisma.Decimal,
    _minFee?: Prisma.Decimal,
  ): Prisma.Decimal {
    const upperTierLimit = new PrismaRuntime.Decimal('200.00');

    return amount.lessThanOrEqualTo(upperTierLimit)
      ? new PrismaRuntime.Decimal('2.00')
      : new PrismaRuntime.Decimal('4.00');
  }
}
