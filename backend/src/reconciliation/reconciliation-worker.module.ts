import { Module } from '@nestjs/common';
import { RabbitMqModule } from '../events/rabbitmq.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ReconciliationEventsConsumer } from './payment-events.consumer';

@Module({
  imports: [PrismaModule, RabbitMqModule],
  providers: [ReconciliationEventsConsumer],
})
export class ReconciliationWorkerModule {}
