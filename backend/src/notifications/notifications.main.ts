import { NestFactory } from '@nestjs/core';
import { NotificationsWorkerModule } from './notifications-worker.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(
    NotificationsWorkerModule,
  );
  app.enableShutdownHooks();
}

void bootstrap();
