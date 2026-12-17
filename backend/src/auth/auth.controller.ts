import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { AccountType } from '../../generated/prisma/enums';
import { AuthService } from './auth.service';
import type {
  AuthenticatedAccount,
  LoginResponse,
} from './auth.types';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'email', 'phone', 'password', 'accountType'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 },
        email: { type: 'string', format: 'email' },
        phone: { type: 'string', example: '+201012345678' },
        password: { type: 'string', minLength: 12, maxLength: 128 },
        accountType: {
          type: 'string',
          enum: [AccountType.Agent, AccountType.Customer],
        },
      },
    },
  })
  register(@Body() body: unknown): Promise<AuthenticatedAccount> {
    return this.authService.register(body);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['email', 'password'],
      properties: {
        email: { type: 'string', format: 'email' },
        password: { type: 'string', maxLength: 128 },
      },
    },
  })
  login(@Body() body: unknown): Promise<LoginResponse> {
    return this.authService.login(body);
  }

  @Get('me')
  @ApiBearerAuth('JWT-auth')
  me(@CurrentUser() account: AuthenticatedAccount): AuthenticatedAccount {
    return account;
  }

}

@ApiTags('admin')
@Controller('admin')
export class AdminSupportAccountsController {
  constructor(private readonly authService: AuthService) {}

  @Post('support-accounts')
  @ApiBearerAuth('JWT-auth')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'email', 'phone', 'password'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 },
        email: { type: 'string', format: 'email' },
        phone: { type: 'string', example: '+201012345678' },
        password: { type: 'string', minLength: 12, maxLength: 128 },
      },
    },
  })
  createSupportAccount(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ): Promise<AuthenticatedAccount> {
    return this.authService.createSupportAccount(actor, body);
  }
}
