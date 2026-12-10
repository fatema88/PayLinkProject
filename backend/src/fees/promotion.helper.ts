import type { Prisma } from '../../generated/prisma/client';

export interface PromotionDetails {
  billerId: number;
  startDate: Date;
  endDate: Date;
  isActive: boolean;
}

export function isPromotionActive(
  _promotion: PromotionDetails,
  _billerId: number,
  _now: Date,
): boolean {
  throw new Error('Not implemented');
}

export function calculatePromotionalFee(
  _normalFee: Prisma.Decimal,
  _promotion: PromotionDetails,
  _billerId: number,
  _now: Date,
): Prisma.Decimal {
  throw new Error('Not implemented');
}
