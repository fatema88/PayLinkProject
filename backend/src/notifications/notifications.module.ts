import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import {
  NOTIFICATION_SENDER,
  SimulatedNotificationSender,
} from './notification-sender';

@Module({
  imports: [PrismaModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    SimulatedNotificationSender,
    {
      provide: NOTIFICATION_SENDER,
      useExisting: SimulatedNotificationSender,
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
