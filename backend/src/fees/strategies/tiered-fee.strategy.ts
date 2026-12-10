import type { Prisma } from '../../../generated/prisma/client';
import type { FeeStrategy } from './fee-strategy';

export class TieredFeeStrategy implements FeeStrategy {
  calculate(
    _amount: Prisma.Decimal,
    _feeValue: Prisma.Decimal,
    _minFee?: Prisma.Decimal,
  ): Prisma.Decimal {
    throw new Error('Not implemented');
  }
}
