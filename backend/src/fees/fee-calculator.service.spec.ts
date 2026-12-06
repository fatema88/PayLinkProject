import { FeeCalculator } from './fee-calculator.service';

describe('FeeCalculator', () => {
  const calculator = new FeeCalculator();

  it('calculates fixed electricity and water fees', () => {
    expect(
      calculator.calculate('350.00', { type: 'Fixed', value: '2.50' }),
    ).toBe('2.50');
  });

  it('rounds percentage fees half up to two decimals', () => {
    expect(
      calculator.calculate('150.50', {
        type: 'Percentage',
        rate: '1.5',
        minimum: '1.00',
      }),
    ).toBe('2.26');
  });

  it('applies the percentage minimum fee', () => {
    expect(
      calculator.calculate('20.00', {
        type: 'Percentage',
        rate: '1.5',
        minimum: '1.00',
      }),
    ).toBe('1.00');
  });

  it('selects the correct tier at and above the threshold', () => {
    const policy = {
      type: 'Tiered' as const,
      threshold: '200.00',
      atOrBelow: '2.00',
      above: '4.00',
    };

    expect(calculator.calculate('200.00', policy)).toBe('2.00');
    expect(calculator.calculate('200.01', policy)).toBe('4.00');
  });

  it('waives the fee only for the configured biller during the promotion', () => {
    const promotion = {
      billerId: 3,
      startsAt: new Date('2026-12-01T00:00:00.000Z'),
      endsAt: new Date('2026-12-10T23:59:59.999Z'),
    };
    const time = new Date('2026-12-06T12:00:00.000Z');
    const policy = { type: 'Fixed' as const, value: '2.50' };

    expect(
      calculator.calculate('350.00', policy, {
        billerId: 3,
        promotion,
        now: time,
      }),
    ).toBe('0.00');
    expect(
      calculator.calculate('350.00', policy, {
        billerId: 4,
        promotion,
        now: time,
      }),
    ).toBe('2.50');
  });

  it('calculates agent commission at 40 percent with exact rounding', () => {
    expect(calculator.calculateCommission('2.26')).toBe('0.90');
    expect(calculator.calculateCommission('0.00')).toBe('0.00');
  });
});