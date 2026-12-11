import { Module } from '@nestjs/common';
import { BillersModule } from '../billers/billers.module';
import { FeesModule } from '../fees/fees.module';
import { PrismaModule } from '../prisma/prisma.module';
import { BillInquiriesController } from './bill-inquiries.controller';
import { BillInquiriesService } from './bill-inquiries.service';

@Module({
  imports: [PrismaModule, BillersModule, FeesModule],
  controllers: [BillInquiriesController],
  providers: [BillInquiriesService],
})
export class BillInquiriesModule {}
