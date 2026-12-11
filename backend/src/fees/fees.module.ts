import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { FeeCalculatorService } from './fee-calculator.service';
import { FeeRulesController } from './fee-rules.controller';
import { FeeRulesService } from './fee-rules.service';

@Module({
  imports: [PrismaModule],
  controllers: [FeeRulesController],
  providers: [FeeCalculatorService, FeeRulesService],
  exports: [FeeCalculatorService],
})
export class FeesModule {}
