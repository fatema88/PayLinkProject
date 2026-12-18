import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { OutboxService } from './outbox.service';
import { RabbitMqModule } from './rabbitmq.module';

@Module({
  imports: [PrismaModule, RabbitMqModule],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class EventsModule {}
