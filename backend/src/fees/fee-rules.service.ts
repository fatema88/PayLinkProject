import { Injectable } from '@nestjs/common';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class FeeRulesService {
  constructor(private readonly prisma: PrismaService) {}

  async listFeeRules(_actor: AuthenticatedAccount) {
    throw new Error('Not implemented');
  }

  async createFeeRule(_actor: AuthenticatedAccount, _input: unknown) {
    throw new Error('Not implemented');
  }

  async updateFeeRule(
    _actor: AuthenticatedAccount,
    _ruleId: number,
    _input: unknown,
  ) {
    throw new Error('Not implemented');
  }

  async deleteFeeRule(_actor: AuthenticatedAccount, _ruleId: number) {
    throw new Error('Not implemented');
  }
}
