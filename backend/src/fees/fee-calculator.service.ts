import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class FeeCalculatorService {
  constructor(private readonly prisma: PrismaService) {}

  async calculateFee(
    _serviceId: number,
    _amount: Prisma.Decimal,
    _now = new Date(),
  ): Promise<Prisma.Decimal> {
    throw new Error('Not implemented');
  }
}
