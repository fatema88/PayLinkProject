import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { parseAccountStatusInput, parseSettlementInput } from './operations.dto';
import { OperationsService } from './operations.service';

@ApiTags('admin/support/reconciliation')
@ApiBearerAuth('JWT-auth')
@Controller()
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Patch('admin/customers/:customerId/verification')
  verifyCustomer(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('customerId', ParseIntPipe) customerId: number,
  ) {
    return this.operations.verifyCustomer(actor, customerId);
  }

  @Patch('support/accounts/:accountId/status')
  setAccountStatus(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('accountId', ParseIntPipe) accountId: number,
    @Body() body: unknown,
  ) {
    return this.operations.setAccountStatus(
      actor,
      accountId,
      { status: parseAccountStatusInput(body) },
    );
  }

  @Get('support/payments')
  searchPayments(
    @CurrentUser() actor: AuthenticatedAccount,
    @Query('reference') reference?: string,
  ) {
    return this.operations.searchPayments(actor, reference ?? '');
  }

  @Get('support/payments/:paymentId')
  getSupportPayment(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('paymentId', ParseIntPipe) paymentId: number,
  ) {
    return this.operations.getPayment(actor, paymentId);
  }

  @Post('support/refund-requests/:requestId/approve')
  approveRefund(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('requestId', ParseIntPipe) requestId: number,
  ) {
    return this.operations.approveRefund(actor, requestId);
  }

  @Get('support/refund-requests')
  listPendingRefundRequests(@CurrentUser() actor: AuthenticatedAccount) {
    return this.operations.listPendingRefundRequests(actor);
  }

  @Post('support/refund-requests/:requestId/reject')
  rejectRefund(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('requestId', ParseIntPipe) requestId: number,
    @Body() body: unknown,
  ) {
    return this.operations.rejectRefund(actor, requestId, body);
  }

  @Get('admin/limits')
  listLimits(@CurrentUser() actor: AuthenticatedAccount) {
    return this.operations.listLimits(actor);
  }

  @Patch('admin/limits/:limitId')
  updateLimit(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('limitId', ParseIntPipe) limitId: number,
    @Body() body: unknown,
  ) {
    return this.operations.updateLimit(actor, limitId, body);
  }

  @Post('reconciliation/settlements')
  uploadSettlement(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.operations.uploadSettlement(actor, parseSettlementInput(body));
  }

  @Get('reconciliation/reports')
  listReports(@CurrentUser() actor: AuthenticatedAccount) {
    return this.operations.listReports(actor);
  }

  @Get('reconciliation/reports/:reportId')
  getReport(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('reportId', ParseIntPipe) reportId: number,
  ) {
    return this.operations.getReport(actor, reportId);
  }

  @Get('admin/audit-logs')
  listAuditLogs(
    @CurrentUser() actor: AuthenticatedAccount,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.operations.listAuditLogs(
      actor,
      Number.parseInt(page, 10) || 1,
      Number.parseInt(limit, 10) || 20,
    );
  }

  @Get('admin/dashboard/daily-summary')
  @ApiOperation({ summary: 'Daily payment, fee, commission and failure summary' })
  dailySummary(@CurrentUser() actor: AuthenticatedAccount) {
    return this.operations.dailySummary(actor);
  }
}
