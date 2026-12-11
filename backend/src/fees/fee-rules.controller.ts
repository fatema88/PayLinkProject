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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { FeeRulesService } from './fee-rules.service';

@ApiTags('fee rules')
@ApiBearerAuth('JWT-auth')
@Controller()
export class FeeRulesController {
  constructor(private readonly feeRulesService: FeeRulesService) {}

  @Get('admin/fee-rules')
  @ApiOperation({ summary: 'List fee rules' })
  listFeeRules(@CurrentUser() actor: AuthenticatedAccount) {
    return this.feeRulesService.listFeeRules(actor);
  }

  @Post('admin/fee-rules')
  @ApiOperation({ summary: 'Create a fee rule' })
  createFeeRule(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.feeRulesService.createFeeRule(actor, body);
  }

  @Patch('admin/fee-rules/:ruleId')
  @ApiOperation({ summary: 'Update a fee rule' })
  updateFeeRule(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ruleId', ParseIntPipe) ruleId: number,
    @Body() body: unknown,
  ) {
    return this.feeRulesService.updateFeeRule(actor, ruleId, body);
  }

  @Delete('admin/fee-rules/:ruleId')
  @ApiOperation({ summary: 'Delete a fee rule' })
  deleteFeeRule(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ruleId', ParseIntPipe) ruleId: number,
  ) {
    return this.feeRulesService.deleteFeeRule(actor, ruleId);
  }
}
