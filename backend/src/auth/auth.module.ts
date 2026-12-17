import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import {
  AdminSupportAccountsController,
  AuthController,
} from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthProvider } from './jwt-auth.provider';

@Module({
  imports: [PrismaModule],
  controllers: [AuthController, AdminSupportAccountsController],
  providers: [AuthService, JwtAuthProvider],
})
export class AuthModule {}
