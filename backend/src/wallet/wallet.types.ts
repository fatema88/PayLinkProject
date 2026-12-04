import type { PaymentMethod } from '../../generated/prisma/enums';

export interface WalletResponse {
  id: number;
  currency: string;
  availableBalance: string;
  heldBalance: string;
}

export interface TopUpResponse {
  id: number;
  walletId: number;
  amount: string;
  paymentMethod: PaymentMethod;
  status: string;
  reference: string;
  createdAt: Date;
}

export interface CreateTopUpResponse {
  topUp: TopUpResponse;
  wallet: WalletResponse;
  declineReason?: string;
}

export interface PaginationResponse<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface WalletTransactionResponse {
  id: number;
  date: Date;
  type: string;
  balanceType: string;
  amount: string;
  reference: string;
}

export interface WalletLedgerEntryResponse {
  id: number;
  walletId: number;
  paymentId: number | null;
  topUpId: number | null;
  entryType: string;
  balanceType: string;
  amount: string;
  reference: string;
  createdAt: Date;
}
