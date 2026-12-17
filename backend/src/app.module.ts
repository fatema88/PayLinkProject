import 'dotenv/config';
import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { BillersModule } from './billers/billers.module';
import { BillInquiriesModule } from './bill-inquiries/bill-inquiries.module';
import { validateBillInquiryFingerprintSecret } from './bill-inquiries/bill-inquiry-fingerprint';
import { FeesModule } from './fees/fees.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaModule } from './prisma/prisma.module';
import { WalletModule } from './wallet/wallet.module';
import { OperationsModule } from './operations/operations.module';
import { SupportModule } from './support/support.module';
import {
  validatePaymentDispatchEncryptionKey,
  validateTopUpNetCallbackSecret,
} from './payments/payment-security';

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
  throw new Error('JWT_SECRET must be configured with at least 32 bytes.');
}
validateBillInquiryFingerprintSecret(
  process.env['BILL_INQUIRY_FINGERPRINT_SECRET'],
);
validatePaymentDispatchEncryptionKey(
  process.env['PAYMENT_DISPATCH_ENCRYPTION_KEY'],
);
validateTopUpNetCallbackSecret(process.env['TOPUPNET_CALLBACK_SECRET']);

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
    BillInquiriesModule,
    FeesModule,
    PaymentsModule,
    WalletModule,
    OperationsModule,
    SupportModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
