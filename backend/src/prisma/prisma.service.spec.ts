import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  let module: TestingModule;
  const originalDatabaseUrl = process.env['DATABASE_URL'];
  const originalJwtSecret = process.env['JWT_SECRET'];
  const originalBillInquiryFingerprintSecret =
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
  const originalCallbackSecret = process.env['TOPUPNET_CALLBACK_SECRET'];
  const originalDispatchKey = process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];

  beforeEach(async () => {
    process.env['DATABASE_URL'] =
      'postgresql://test:test@localhost:5432/paylink_test';
    process.env['JWT_SECRET'] = 'test-jwt-secret-with-at-least-32-bytes';
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
      'test-bill-inquiry-fingerprint-secret';
    process.env['TOPUPNET_CALLBACK_SECRET'] =
      'test-topupnet-callback-secret-with-at-least-32-bytes';
    process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'] = '2'.repeat(64);
    const { AppModule } = await import('../app.module');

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
    if (originalJwtSecret === undefined) {
      delete process.env['JWT_SECRET'];
    } else {
      process.env['JWT_SECRET'] = originalJwtSecret;
    }
    if (originalBillInquiryFingerprintSecret === undefined) {
      delete process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];
    } else {
      process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
        originalBillInquiryFingerprintSecret;
    }
    if (originalCallbackSecret === undefined) {
      delete process.env['TOPUPNET_CALLBACK_SECRET'];
    } else {
      process.env['TOPUPNET_CALLBACK_SECRET'] = originalCallbackSecret;
    }
    if (originalDispatchKey === undefined) {
      delete process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'];
    } else {
      process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'] = originalDispatchKey;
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
