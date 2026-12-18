import { Module } from '@nestjs/common';
import { RabbitMqModule } from '../events/rabbitmq.module';
import { NotificationsModule } from './notifications.module';
import { PaymentEventsConsumer } from './payment-events.consumer';

@Module({
  imports: [RabbitMqModule, NotificationsModule],
  providers: [PaymentEventsConsumer],
})
export class NotificationsWorkerModule {}
