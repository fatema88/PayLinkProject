import type {
  AccountStatus,
  AccountType,
  VerificationLevel,
} from '../../generated/prisma/enums';

export interface AuthenticatedAccount {
  id: number;
  name: string;
  email: string;
  phone: string;
  accountType: AccountType;
  verificationLevel: VerificationLevel;
  status: AccountStatus;
  createdAt: Date;
  wallet: {
    id: number;
    currency: string;
  } | null;
}

export interface LoginResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  account: AuthenticatedAccount;
}
