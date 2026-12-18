import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { PaymentsModule } from '../payments/payments.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ReconciliationService } from './reconciliation.service';

@Module({
  imports: [PrismaModule, PaymentsModule, EventsModule],
  providers: [ReconciliationService],
  exports: [ReconciliationService],
})
export class ReconciliationModule {}
