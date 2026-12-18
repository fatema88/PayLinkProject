import { Module } from '@nestjs/common';
import { RabbitMqClient } from './rabbitmq-client';

@Module({
  providers: [RabbitMqClient],
  exports: [RabbitMqClient],
})
export class RabbitMqModule {}
