import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { FeeType } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { calculatePromotionalFee } from './promotion.helper';
import { FixedFeeStrategy } from './strategies/fixed-fee.strategy';
import { PercentageFeeStrategy } from './strategies/percentage-fee.strategy';
import { TieredFeeStrategy } from './strategies/tiered-fee.strategy';

@Injectable()
export class FeeCalculatorService {
  constructor(private readonly prisma: PrismaService) {}

  async calculateFee(
    serviceId: number,
    amount: Prisma.Decimal,
    now = new Date(),
  ): Promise<Prisma.Decimal> {
    const feeRule = await this.prisma.feeRule.findFirst({
      where: { serviceId },
      orderBy: { id: 'desc' },
    });

    if (!feeRule) {
      throw new NotFoundException(
        `No FeeRule configured for service ${serviceId}`,
      );
    }

    const fee = this.calculateRuleFee(feeRule, amount);
    const service = await this.prisma.service.findUnique({
      where: { id: serviceId },
      select: { billerId: true },
    });

    if (!service) {
      throw new NotFoundException(`Service ${serviceId} not found`);
    }

    const promotion = await this.prisma.promotion.findFirst({
      where: {
        billerId: service.billerId,
        isActive: true,
        startDate: { lte: now },
        endDate: { gte: now },
      },
    });

    if (!promotion) {
      return fee;
    }

    return calculatePromotionalFee(
      fee,
      {
        billerId: promotion.billerId,
        startDate: promotion.startDate,
        endDate: promotion.endDate,
        isActive: promotion.isActive,
      },
      service.billerId,
      now,
    );
  }

  private calculateRuleFee(
    feeRule: {
      feeType: string;
      feeValue: Prisma.Decimal;
      minFee?: Prisma.Decimal | null;
      tierThreshold?: Prisma.Decimal | null;
      tierHighValue?: Prisma.Decimal | null;
    },
    amount: Prisma.Decimal,
  ): Prisma.Decimal {
    switch (feeRule.feeType) {
      case FeeType.Fixed:
        return new FixedFeeStrategy().calculate(amount, feeRule.feeValue);
      case FeeType.Percentage:
        return new PercentageFeeStrategy().calculate(
          amount,
          feeRule.feeValue,
          feeRule.minFee ?? undefined,
        );
      case FeeType.Tiered:
        return new TieredFeeStrategy().calculate(
          amount,
          feeRule.feeValue,
          undefined,
          feeRule.tierThreshold,
          feeRule.tierHighValue,
        );
      default:
        throw new Error(`Unsupported FeeType: ${feeRule.feeType}`);
    }
  }
}
