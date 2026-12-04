import '@nestjs/authentication';

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    refreshTokens: false;
  }
}
