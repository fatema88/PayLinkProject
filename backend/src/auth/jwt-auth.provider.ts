import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { AuthenticatedAccount } from './auth.types';
import { AuthService } from './auth.service';

@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<AuthenticatedAccount> {
  constructor(
    private readonly authService: AuthService,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: 'paylink-api' });
    registry.registerProvider(this);
  }

  async validate({ sub }: JwtClaims): Promise<AuthenticatedAccount | null> {
    if (!sub) {
      return null;
    }

    return this.authService.findActiveAccount(sub);
  }
}
