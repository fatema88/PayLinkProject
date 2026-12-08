import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BillerCatalogController } from './biller-catalog.controller';
import { BillerCatalogService } from './biller-catalog.service';
import { BillerAdapterFactory } from './biller-adapter.factory';

@Module({
  imports: [PrismaModule],
  controllers: [BillerCatalogController],
  providers: [BillerAdapterFactory, BillerCatalogService],
  exports: [BillerAdapterFactory],
})
export class BillersModule {}