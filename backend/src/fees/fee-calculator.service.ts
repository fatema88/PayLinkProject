import { Injectable } from '@nestjs/common';

export type FeePolicy =
  | { type: 'Fixed'; value: string }
  | { type: 'Percentage'; rate: string; minimum: string }
  | {
      type: 'Tiered';
      threshold: string;
      atOrBelow: string;
      above: string;
    };

export interface FeePromotion {
  billerId: number;
  startsAt: Date;
  endsAt: Date;
}

export interface FeeCalculationContext {
  billerId: number;
  promotion?: FeePromotion;
  now: Date;
}

interface Strategy<T extends FeePolicy> {
  calculate(amountMinor: bigint, policy: T): bigint;
}

class FixedFeeStrategy implements Strategy<Extract<FeePolicy, { type: 'Fixed' }>> {
  calculate(_amountMinor: bigint, policy: Extract<FeePolicy, { type: 'Fixed' }>) {
    return parseMoney(policy.value);
  }
}

class PercentageFeeStrategy
  implements Strategy<Extract<FeePolicy, { type: 'Percentage' }>>
{
  calculate(
    amountMinor: bigint,
    policy: Extract<FeePolicy, { type: 'Percentage' }>,
  ) {
    const { numerator, denominator } = parseRate(policy.rate);
    const percentageFee = roundHalfUp(amountMinor * numerator, denominator * 100n);
    return percentageFee > parseMoney(policy.minimum)
      ? percentageFee
      : parseMoney(policy.minimum);
  }
}

class TieredFeeStrategy implements Strategy<Extract<FeePolicy, { type: 'Tiered' }>> {
  calculate(amountMinor: bigint, policy: Extract<FeePolicy, { type: 'Tiered' }>) {
    return amountMinor <= parseMoney(policy.threshold)
      ? parseMoney(policy.atOrBelow)
      : parseMoney(policy.above);
  }
}

@Injectable()
export class FeeCalculator {
  private readonly fixedStrategy = new FixedFeeStrategy();
  private readonly percentageStrategy = new PercentageFeeStrategy();
  private readonly tieredStrategy = new TieredFeeStrategy();

  calculate(
    amount: string,
    policy: FeePolicy,
    context?: FeeCalculationContext,
  ): string {
    const amountMinor = parseMoney(amount);
    if (isPromotionActive(context)) {
      return '0.00';
    }

    let feeMinor: bigint;
    switch (policy.type) {
      case 'Fixed':
        feeMinor = this.fixedStrategy.calculate(amountMinor, policy);
        break;
      case 'Percentage':
        feeMinor = this.percentageStrategy.calculate(amountMinor, policy);
        break;
      case 'Tiered':
        feeMinor = this.tieredStrategy.calculate(amountMinor, policy);
        break;
    }
    return formatMoney(feeMinor);
  }

  calculateCommission(serviceFee: string): string {
    const feeMinor = parseMoney(serviceFee);
    return formatMoney(roundHalfUp(feeMinor * 40n, 100n));
  }
}

function isPromotionActive(context: FeeCalculationContext | undefined): boolean {
  const promotion = context?.promotion;
  return (
    promotion !== undefined &&
    context.billerId === promotion.billerId &&
    context.now >= promotion.startsAt &&
    context.now <= promotion.endsAt
  );
}

function parseMoney(value: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) {
    throw new Error('Money must be a non-negative decimal with up to two places.');
  }
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
}

function parseRate(value: string): { numerator: bigint; denominator: bigint } {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) {
    throw new Error('Percentage rate must be a non-negative decimal.');
  }
  const decimal = match[2] ?? '';
  return {
    numerator: BigInt(`${match[1]}${decimal}`),
    denominator: 10n ** BigInt(decimal.length),
  };
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

function formatMoney(minorUnits: bigint): string {
  const whole = minorUnits / 100n;
  const fraction = String(minorUnits % 100n).padStart(2, '0');
  return `${whole}.${fraction}`;
}