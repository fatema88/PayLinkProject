import type { Prisma } from '../../../generated/prisma/client';

export interface FeeStrategy {
  calculate(
    amount: Prisma.Decimal,
    feeValue: Prisma.Decimal,
    minFee?: Prisma.Decimal,
  ): Prisma.Decimal;
}
