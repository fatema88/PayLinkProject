import type { Prisma } from '../../../generated/prisma/client';
import type { FeeStrategy } from './fee-strategy';

// Pattern: Strategy, because percentage fees encapsulate their own fee calculation rules.
export class PercentageFeeStrategy implements FeeStrategy {
  calculate(
    _amount: Prisma.Decimal,
    _feeValue: Prisma.Decimal,
    _minFee?: Prisma.Decimal,
  ): Prisma.Decimal {
    throw new Error('Not implemented');
  }
}
