import { Module } from '@nestjs/common';
import { BillersModule } from '../billers/billers.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { WalletModule } from '../wallet/wallet.module';
import { PaymentsController } from './payments.controller';
import { TopUpNetCallbackController } from './topupnet-callback.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [
    PrismaModule,
    BillersModule,
    NotificationsModule,
    WalletModule,
    EventsModule,
  ],
  controllers: [PaymentsController, TopUpNetCallbackController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
