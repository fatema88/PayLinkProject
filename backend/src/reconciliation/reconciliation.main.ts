import { NestFactory } from '@nestjs/core';
import { ReconciliationWorkerModule } from './reconciliation-worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(
    ReconciliationWorkerModule,
  );
  app.enableShutdownHooks();
}

void bootstrap();
