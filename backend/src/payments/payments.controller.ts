import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiBody,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  parsePaymentId,
  parsePaymentPagination,
  parseCreatePaymentInput,
  parseCreateRefundRequestInput,
} from './payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@ApiBearerAuth('JWT-auth')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @ApiBody({
    schema: {
      type: 'object',
      required: ['billInquiryId', 'idempotencyKey', 'fields'],
      additionalProperties: false,
      properties: {
        billInquiryId: { type: 'integer', minimum: 1 },
        idempotencyKey: { type: 'string', minLength: 1, maxLength: 128 },
        fields: {
          type: 'object',
          minProperties: 1,
          additionalProperties: { type: 'string' },
        },
        customerAccountId: {
          type: 'integer',
          minimum: 1,
          description: 'Required for Agent payments; identifies the target customer.',
        },
      },
    },
  })
  createPayment(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.paymentsService.createPayment(
      actor,
      parseCreatePaymentInput(body),
    );
  }

  @Post(':paymentId/refund-requests')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['reason'],
      additionalProperties: false,
      properties: {
        reason: { type: 'string', minLength: 1, maxLength: 1000 },
      },
    },
  })
  createRefundRequest(
    @CurrentUser() actor: AuthenticatedAccount | null,
    @Param('paymentId') paymentId: string,
    @Body() body: unknown,
  ) {
    return this.paymentsService.createRefundRequest(
      actor,
      parsePaymentId(paymentId),
      parseCreateRefundRequestInput(body),
    );
  }

  @Get(':paymentId/refund-requests')
  listRefundRequests(
    @CurrentUser() actor: AuthenticatedAccount | null,
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.listRefundRequests(
      actor,
      parsePaymentId(paymentId),
    );
  }

  @Get()
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  listPayments(
    @CurrentUser() actor: AuthenticatedAccount,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.paymentsService.listPayments(
      actor,
      parsePaymentPagination(page, limit),
    );
  }

  @Get(':paymentId/receipt')
  getPaymentReceipt(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getPaymentReceipt(
      actor,
      parsePaymentId(paymentId),
    );
  }

  @Get(':paymentId')
  getPayment(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getPayment(
      actor,
      parsePaymentId(paymentId),
    );
  }
}
