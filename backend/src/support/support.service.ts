import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountType, SupportTicketStatus } from '../../generated/prisma/enums';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateSupportTicketInput } from './support.dto';

const senderSelect = {
  id: true,
  name: true,
  accountType: true,
} as const;

@Injectable()
export class SupportService {
  constructor(private readonly prisma: PrismaService) {}

  createTicket(actor: AuthenticatedAccount, input: CreateSupportTicketInput) {
    ensureCustomer(actor);
    return this.prisma.supportTicket.create({
      data: {
        customerAccountId: actor.id,
        subject: input.subject,
        messages: {
          create: {
            senderAccountId: actor.id,
            message: input.message,
          },
        },
      },
      include: {
        customer: { select: { id: true, name: true, email: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: senderSelect } },
        },
      },
    });
  }

  listCustomerTickets(actor: AuthenticatedAccount) {
    ensureCustomer(actor);
    return this.prisma.supportTicket.findMany({
      where: { customerAccountId: actor.id },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sender: { select: senderSelect } },
        },
      },
    });
  }

  async getCustomerTicket(actor: AuthenticatedAccount, ticketId: number) {
    ensureCustomer(actor);
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id: ticketId, customerAccountId: actor.id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: senderSelect } },
        },
      },
    });
    if (!ticket) {
      throw new NotFoundException(`Support ticket ${ticketId} not found.`);
    }
    return ticket;
  }

  listAdminTickets(actor: AuthenticatedAccount) {
    ensureSupportOrAdmin(actor);
    return this.prisma.supportTicket.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: {
        customer: { select: { id: true, name: true, email: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sender: { select: senderSelect } },
        },
      },
    });
  }

  async getAdminTicket(actor: AuthenticatedAccount, ticketId: number) {
    ensureSupportOrAdmin(actor);
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        customer: { select: { id: true, name: true, email: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: senderSelect } },
        },
      },
    });
    if (!ticket) {
      throw new NotFoundException(`Support ticket ${ticketId} not found.`);
    }
    return ticket;
  }

  replyAsCustomer(
    actor: AuthenticatedAccount,
    ticketId: number,
    input: { message: string },
  ) {
    ensureCustomer(actor);
    return this.reply(actor, ticketId, input.message, {
      customerAccountId: actor.id,
      status: SupportTicketStatus.Open,
    });
  }

  replyAsAdmin(
    actor: AuthenticatedAccount,
    ticketId: number,
    input: { message: string },
  ) {
    ensureSupportOrAdmin(actor);
    return this.reply(actor, ticketId, input.message, {
      status: SupportTicketStatus.Answered,
    });
  }

  private reply(
    actor: AuthenticatedAccount,
    ticketId: number,
    message: string,
    ticketUpdate: {
      customerAccountId?: number;
      status: SupportTicketStatus;
    },
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const ticket = await transaction.supportTicket.findFirst({
        where: {
          id: ticketId,
          ...(ticketUpdate.customerAccountId === undefined
            ? {}
            : { customerAccountId: ticketUpdate.customerAccountId }),
        },
        select: { id: true },
      });
      if (!ticket) {
        throw new NotFoundException(`Support ticket ${ticketId} not found.`);
      }

      await transaction.supportTicket.update({
        where: { id: ticketId },
        data: { status: ticketUpdate.status },
      });
      const created = await transaction.supportMessage.create({
        data: {
          ticketId,
          senderAccountId: actor.id,
          message,
        },
        include: { sender: { select: senderSelect } },
      });
      await transaction.auditRecord.create({
        data: {
          actorAccountId: actor.id,
          action: 'SUPPORT_TICKET_REPLIED',
          entityType: 'SupportTicket',
          entityId: ticketId,
          reason: 'support_ticket_reply',
          details: { messageId: created.id },
        },
      });
      return created;
    });
  }
}

function ensureCustomer(actor: AuthenticatedAccount): void {
  if (actor.accountType !== AccountType.Customer) {
    throw new ForbiddenException('Only customers can manage their tickets.');
  }
}

function ensureSupportOrAdmin(actor: AuthenticatedAccount): void {
  if (
    actor.accountType !== AccountType.Support &&
    actor.accountType !== AccountType.Admin
  ) {
    throw new ForbiddenException(
      'Only support staff or admins can manage the support inbox.',
    );
  }
}
