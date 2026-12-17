import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import {
  parseCreateSupportTicketInput,
  parseSupportMessageInput,
} from './support.dto';
import { SupportService } from './support.service';

@ApiTags('support')
@ApiBearerAuth('JWT-auth')
@Controller()
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post('support/tickets')
  createTicket(
    @CurrentUser() actor: AuthenticatedAccount,
    @Body() body: unknown,
  ) {
    return this.support.createTicket(
      actor,
      parseCreateSupportTicketInput(body),
    );
  }

  @Get('support/tickets')
  listCustomerTickets(@CurrentUser() actor: AuthenticatedAccount) {
    return this.support.listCustomerTickets(actor);
  }

  @Get('support/tickets/:ticketId')
  getCustomerTicket(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ticketId', ParseIntPipe) ticketId: number,
  ) {
    return this.support.getCustomerTicket(actor, ticketId);
  }

  @Post('support/tickets/:ticketId/messages')
  replyAsCustomer(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() body: unknown,
  ) {
    return this.support.replyAsCustomer(
      actor,
      ticketId,
      parseSupportMessageInput(body),
    );
  }

  @Get('admin/support/tickets')
  listAdminTickets(@CurrentUser() actor: AuthenticatedAccount) {
    return this.support.listAdminTickets(actor);
  }

  @Get('admin/support/tickets/:ticketId')
  getAdminTicket(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ticketId', ParseIntPipe) ticketId: number,
  ) {
    return this.support.getAdminTicket(actor, ticketId);
  }

  @Post('admin/support/tickets/:ticketId/messages')
  replyAsAdmin(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() body: unknown,
  ) {
    return this.support.replyAsAdmin(
      actor,
      ticketId,
      parseSupportMessageInput(body),
    );
  }
}
