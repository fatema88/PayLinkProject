import type { Prisma } from '../../../generated/prisma/client';
import type { FeeStrategy } from './fee-strategy';

// Pattern: Strategy, because fixed fees are calculated independently of the fee type selection.
export class FixedFeeStrategy implements FeeStrategy {
  calculate(
    _amount: Prisma.Decimal,
    _feeValue: Prisma.Decimal,
    _minFee?: Prisma.Decimal,
  ): Prisma.Decimal {
    throw new Error('Not implemented');
  }
}
