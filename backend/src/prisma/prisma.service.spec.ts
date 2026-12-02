import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  let module: TestingModule;
  const originalDatabaseUrl = process.env['DATABASE_URL'];

  beforeEach(async () => {
    process.env['DATABASE_URL'] =
      'postgresql://test:test@localhost:5432/paylink_test';

    module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
  });

  afterEach(async () => {
    await module.close();
    if (originalDatabaseUrl === undefined) {
      delete process.env['DATABASE_URL'];
    } else {
      process.env['DATABASE_URL'] = originalDatabaseUrl;
    }
  });

  it('is injectable through AppModule', () => {
    expect(module.get(PrismaService)).toBeDefined();
  });

  it('connects and disconnects using Nest lifecycle hooks', async () => {
    const prisma = module.get(PrismaService);
    const connect = jest.spyOn(prisma, '$connect').mockResolvedValue();
    const disconnect = jest.spyOn(prisma, '$disconnect').mockResolvedValue();

    await prisma.onModuleInit();
    await prisma.onModuleDestroy();

    expect(connect).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
