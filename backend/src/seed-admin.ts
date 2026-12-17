import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { PrismaModule } from './prisma/prisma.module';
import { AdminProvisioningService } from './auth/admin-provisioning.service';

function requiredJwtSecret(): string {
  const secret = process.env['JWT_SECRET'];
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 bytes.');
  }
  return secret;
}

@Module({
  imports: [
    AuthenticationModule.forRoot({
      accessToken: {
        key: requiredJwtSecret(),
        issuer: 'paylink-api',
        audience: 'paylink-client',
        ttl: '15m',
      },
      refreshToken: false,
    }),
    PrismaModule,
  ],
  providers: [AdminProvisioningService],
})
class AdminSeedModule {}

async function seedAdmin(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AdminSeedModule, {
    logger: false,
  });

  try {
    const input = {
      name: process.env['PAYLINK_ADMIN_NAME'] ?? '',
      email: process.env['PAYLINK_ADMIN_EMAIL'] ?? '',
      phone: process.env['PAYLINK_ADMIN_PHONE'] ?? '',
      password: process.env['PAYLINK_ADMIN_PASSWORD'] ?? '',
    };
    const result = await app.get(AdminProvisioningService).provision(input);
    console.info(
      result === 'created'
        ? 'Admin account created.'
        : 'Active Admin already exists; no changes made.',
    );
  } finally {
    await app.close();
  }
}

void seedAdmin().catch((error: unknown) => {
  if (error instanceof Error && error.name === 'ConflictException') {
    console.error(`Admin provisioning stopped: ${error.message}`);
  } else {
    console.error(
      'Admin provisioning failed. Check database connectivity and required environment variables.',
    );
  }
  process.exitCode = 1;
});
