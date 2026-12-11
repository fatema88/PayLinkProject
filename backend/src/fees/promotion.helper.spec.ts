import { Prisma } from '../../generated/prisma/client';
import { calculatePromotionalFee } from './promotion.helper';

describe('calculatePromotionalFee', () => {
  const normalFee = new Prisma.Decimal('4.00');

  it('returns zero when the promotion is active for the same biller', () => {
    const result = calculatePromotionalFee(
      normalFee,
      {
        billerId: 7,
        startDate: new Date('2026-12-01T00:00:00Z'),
        endDate: new Date('2026-12-31T23:59:59Z'),
        isActive: true,
      },
      7,
      new Date('2026-12-11T12:00:00Z'),
    );

    expect(result.toFixed(2)).toBe('0.00');
  });

  it('returns the normal fee when the promotion is expired', () => {
    const result = calculatePromotionalFee(
      normalFee,
      {
        billerId: 7,
        startDate: new Date('2026-11-01T00:00:00Z'),
        endDate: new Date('2026-11-30T23:59:59Z'),
        isActive: true,
      },
      7,
      new Date('2026-12-11T12:00:00Z'),
    );

    expect(result.toFixed(2)).toBe('4.00');
  });

  it('returns the normal fee when the promotion belongs to another biller', () => {
    const result = calculatePromotionalFee(
      normalFee,
      {
        billerId: 8,
        startDate: new Date('2026-12-01T00:00:00Z'),
        endDate: new Date('2026-12-31T23:59:59Z'),
        isActive: true,
      },
      7,
      new Date('2026-12-11T12:00:00Z'),
    );

    expect(result.toFixed(2)).toBe('4.00');
  });

  it('returns the normal fee when the promotion is inactive', () => {
    const result = calculatePromotionalFee(
      normalFee,
      {
        billerId: 7,
        startDate: new Date('2026-12-01T00:00:00Z'),
        endDate: new Date('2026-12-31T23:59:59Z'),
        isActive: false,
      },
      7,
      new Date('2026-12-11T12:00:00Z'),
    );

    expect(result.toFixed(2)).toBe('4.00');
  });
});
