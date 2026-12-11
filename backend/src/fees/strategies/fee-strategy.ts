import { Prisma } from '../../../generated/prisma/client';

export interface FeeStrategy {
  calculate(
    amount: Prisma.Decimal,
    feeValue: Prisma.Decimal,
    minFee?: Prisma.Decimal,
    tierThreshold?: Prisma.Decimal | null,
    tierHighValue?: Prisma.Decimal | null,
  ): Prisma.Decimal;
}

export function roundFee(fee: Prisma.Decimal): Prisma.Decimal {
  return fee.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}
