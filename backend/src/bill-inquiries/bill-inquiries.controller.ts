import { Body, Controller, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { BillInquiriesService } from './bill-inquiries.service';

@ApiTags('bill-inquiries')
@ApiBearerAuth('JWT-auth')
@Controller('bill-inquiries')
export class BillInquiriesController {
  constructor(private readonly billInquiriesService: BillInquiriesService) {}

  @Post()
  @ApiOperation({ summary: 'Inquire about a customer bill' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['serviceId', 'fields'],
      additionalProperties: false,
      properties: {
        serviceId: { type: 'integer', minimum: 1, example: 7 },
        fields: {
          type: 'object',
          minProperties: 1,
          additionalProperties: { type: 'string' },
          example: { meterNumber: '123456789' },
        },
        customerAccountId: {
          type: 'integer',
          minimum: 1,
          description: 'Required for Agent bill inquiries.',
        },
      },
    },
  })
  createInquiry(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.billInquiriesService.createInquiry(actor, body);
  }
}
