import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiBody,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  parsePaginationInput,
  parseTopUpId,
} from './wallet.dto';
import { WalletService } from './wallet.service';

@ApiTags('wallet')
@ApiBearerAuth('JWT-auth')
@Controller('wallet')
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  getWallet(@CurrentUser() account: AuthenticatedAccount) {
    return this.walletService.getWallet(account.id);
  }

  @Get('transactions')
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  getTransactions(
    @CurrentUser() account: AuthenticatedAccount,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.walletService.getTransactions(
      account.id,
      parsePaginationInput(page, limit),
    );
  }

  @Post('top-ups')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['amount', 'paymentMethod'],
      properties: {
        amount: {
          oneOf: [
            { type: 'number', minimum: 0, exclusiveMinimum: true },
            { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$' },
          ],
          example: 200,
        },
        paymentMethod: {
          type: 'string',
          enum: ['SimulatedCard', 'AgentCash'],
        },
        simulatedCardResult: {
          type: 'string',
          enum: ['Approved', 'Declined'],
          default: 'Approved',
          description: 'Optional result used by the simulated card provider.',
        },
        customerAccountId: {
          type: 'integer',
          description: 'Required for AgentCash; the customer receiving the cash.',
        },
      },
    },
  })
  createTopUp(
    @CurrentUser() account: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.walletService.createTopUp(account, body);
  }

  @Get('top-ups/:topUpId')
  getTopUp(
    @CurrentUser() account: AuthenticatedAccount,
    @Param('topUpId') topUpId: string,
  ) {
    return this.walletService.getTopUp(account, parseTopUpId(topUpId));
  }

  @Get('ledger')
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  getLedger(
    @CurrentUser() account: AuthenticatedAccount,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.walletService.getLedger(
      account.id,
      parsePaginationInput(page, limit),
    );
  }
}
