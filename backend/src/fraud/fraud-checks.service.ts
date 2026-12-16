import { AccountStatus } from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';

export interface FraudCheckContext {
  accountStatus: AccountStatus;
  temporarilyBlockedUntil: Date | null;
  now: Date;
  billAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  availableBalance: Prisma.Decimal;
  dailyTotal: Prisma.Decimal;
  dailyLimit: Prisma.Decimal;
  minimumPayment: Prisma.Decimal;
  maximumPayment: Prisma.Decimal;
  attemptsInLastMinute: number;
}

export interface FraudCheckResult {
  reason: string;
  blockUntil?: Date;
}

interface FraudCheckRule {
  check(context: FraudCheckContext): FraudCheckResult | null;
}

class AccountStatusRule implements FraudCheckRule {
  check(context: FraudCheckContext): FraudCheckResult | null {
    if (context.accountStatus === AccountStatus.Blocked) {
      return { reason: 'This account is blocked.' };
    }
    if (
      context.temporarilyBlockedUntil &&
      context.temporarilyBlockedUntil > context.now
    ) {
      return {
        reason: `This account is temporarily blocked until ${context.temporarilyBlockedUntil.toISOString()}.`,
      };
    }
    return null;
  }
}

class VelocityRule implements FraudCheckRule {
  check(context: FraudCheckContext): FraudCheckResult | null {
    if (context.attemptsInLastMinute < 5) {
      return null;
    }
    const blockUntil = new Date(context.now.getTime() + 10 * 60_000);
    return {
      reason: `More than 5 payment attempts in 60 seconds; this account is blocked until ${blockUntil.toISOString()}.`,
      blockUntil,
    };
  }
}

class PaymentAmountRule implements FraudCheckRule {
  check(context: FraudCheckContext): FraudCheckResult | null {
    if (context.billAmount.lt(context.minimumPayment)) {
      return {
        reason: `Payment is below the minimum of ${context.minimumPayment.toFixed(2)} EGP.`,
      };
    }
    if (context.billAmount.gt(context.maximumPayment)) {
      return {
        reason: `Payment is above the maximum of ${context.maximumPayment.toFixed(2)} EGP.`,
      };
    }
    return null;
  }
}

class DailyLimitRule implements FraudCheckRule {
  check(context: FraudCheckContext): FraudCheckResult | null {
    if (context.dailyTotal.add(context.totalAmount).gt(context.dailyLimit)) {
      return {
        reason: `Daily payment limit of ${context.dailyLimit.toFixed(2)} EGP would be exceeded.`,
      };
    }
    return null;
  }
}

class AvailableBalanceRule implements FraudCheckRule {
  check(context: FraudCheckContext): FraudCheckResult | null {
    if (context.availableBalance.lt(context.totalAmount)) {
      return { reason: 'Insufficient available funds.' };
    }
    return null;
  }
}

export class FraudChecksService {
  private readonly rules: readonly FraudCheckRule[] = [
    new AccountStatusRule(),
    new VelocityRule(),
    new PaymentAmountRule(),
    new DailyLimitRule(),
    new AvailableBalanceRule(),
  ];

  evaluate(context: FraudCheckContext): FraudCheckResult | null {
    for (const rule of this.rules) {
      const result = rule.check(context);
      if (result) {
        return result;
      }
    }
    return null;
  }
}
