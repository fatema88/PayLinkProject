import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  parseCreateFeeRuleDto,
  parseUpdateFeeRuleDto,
} from './fee-rules.dto';
import { FeeRulesService } from './fee-rules.service';

@Controller()
export class FeeRulesController {
  constructor(private readonly feeRulesService: FeeRulesService) {}

  @Get('admin/fee-rules')
  listFeeRules(@CurrentUser() actor: AuthenticatedAccount) {
    return this.feeRulesService.listFeeRules(actor);
  }

  @Post('admin/fee-rules')
  createFeeRule(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.feeRulesService.createFeeRule(
      actor,
      parseCreateFeeRuleDto(body),
    );
  }

  @Patch('admin/fee-rules/:ruleId')
  updateFeeRule(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ruleId', ParseIntPipe) ruleId: number,
    @Body() body: unknown,
  ) {
    return this.feeRulesService.updateFeeRule(
      actor,
      ruleId,
      parseUpdateFeeRuleDto(body),
    );
  }

  @Delete('admin/fee-rules/:ruleId')
  deleteFeeRule(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ruleId', ParseIntPipe) ruleId: number,
  ) {
    return this.feeRulesService.deleteFeeRule(actor, ruleId);
  }
}
