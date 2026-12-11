import { Prisma } from '../../generated/prisma/client';

const ZERO_FEE = new Prisma.Decimal('0');

export interface PromotionDetails {
  billerId: number;
  startDate: Date;
  endDate: Date;
  isActive: boolean;
}

export function isPromotionActive(
  promotion: PromotionDetails,
  billerId: number,
  now: Date,
): boolean {
  return (
    promotion.isActive &&
    promotion.billerId === billerId &&
    now >= promotion.startDate &&
    now <= promotion.endDate
  );
}

export function calculatePromotionalFee(
  normalFee: Prisma.Decimal,
  promotion: PromotionDetails,
  billerId: number,
  now: Date,
): Prisma.Decimal {
  return isPromotionActive(promotion, billerId, now)
    ? ZERO_FEE
    : normalFee;
}
