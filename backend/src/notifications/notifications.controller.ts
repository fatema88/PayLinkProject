import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedAccount } from '../auth/auth.types';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth('JWT-auth')
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @ApiOperation({ summary: 'List notifications for the authenticated account' })
  listForAccount(@CurrentUser() actor: AuthenticatedAccount) {
    return this.notifications.listForAccount(actor);
  }

  @Patch('notifications/:notificationId/read')
  @ApiOperation({ summary: 'Mark an owned notification as read' })
  markAsRead(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('notificationId', ParseIntPipe) notificationId: number,
  ) {
    return this.notifications.markAsRead(actor, notificationId);
  }

  @Get('admin/notifications/failed')
  @ApiOperation({ summary: 'List undelivered notifications' })
  listFailedNotifications(@CurrentUser() actor: AuthenticatedAccount) {
    return this.notifications.listFailedNotifications(actor);
  }

  @Post('admin/notifications/:id/retry')
  @ApiOperation({ summary: 'Queue an undelivered notification for retry' })
  retryFailedNotification(
    @CurrentUser() actor: AuthenticatedAccount,
    @Param('id', ParseIntPipe) notificationId: number,
  ) {
    return this.notifications.retryFailedNotification(actor, notificationId);
  }
}
