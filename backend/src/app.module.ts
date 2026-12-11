import 'dotenv/config';
import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { BillersModule } from './billers/billers.module';
import { FeesModule } from './fees/fees.module';
import { PrismaModule } from './prisma/prisma.module';
import { WalletModule } from './wallet/wallet.module';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
  throw new Error('JWT_SECRET must be configured with at least 32 bytes.');
}

@Module({
  imports: [
    AuthenticationModule.forRoot({
      accessToken: {
        key: jwtSecret,
        issuer: 'paylink-api',
        audience: 'paylink-client',
        ttl: '15m',
      },
      refreshToken: false,
    }),
    PrismaModule,
    AuthModule,
    BillersModule,
    FeesModule,
    WalletModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
