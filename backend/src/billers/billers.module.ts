import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BillerCatalogController } from './biller-catalog.controller';
import { BillerCatalogService } from './biller-catalog.service';

@Module({
  imports: [PrismaModule],
  controllers: [BillerCatalogController],
  providers: [BillerCatalogService],
})
export class BillersModule {}