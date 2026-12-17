export interface Account {
  id: number;
  name: string;
  email: string;
  phone: string;
  accountType: string;
  verificationLevel: string;
  status: string;
  createdAt: string;
}

export interface LoginResponse {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  account: Account;
}

export interface InputField {
  fieldName: string;
  fieldType: string;
  isRequired: boolean;
}

export interface BillerService {
  id: number;
  serviceName: string;
  minAmount: string;
  maxAmount: string;
  inputFields: InputField[];
}

export interface Biller {
  id: number;
  name: string;
  services: BillerService[];
}

export interface Wallet {
  id: number;
  currency: string;
  availableBalance: string;
  heldBalance: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface WalletTransaction {
  id: number;
  date: string;
  type: string;
  balanceType: string;
  amount: string;
  reference: string | null;
}

export interface Payment {
  id: number;
  serviceId: number;
  billAmount: string;
  serviceFee: string;
  totalAmount: string;
  status: string;
  rejectionReason?: string;
  billerReference: string | null;
  createdAt: string;
}

export interface Notification {
  id: number;
  paymentId: number | null;
  channel: string;
  message: string;
  deliveryStatus: string;
  isRead: boolean;
  createdAt: string;
}

export interface SupportMessage {
  id: number;
  message: string;
  createdAt: string;
  sender: {
    id: number;
    name: string;
    accountType: string;
  };
}

export interface SupportTicket {
  id: number;
  subject: string;
  status: "Open" | "Answered";
  createdAt: string;
  updatedAt: string;
  customer?: {
    id: number;
    name: string;
    email: string;
  };
  messages: SupportMessage[];
}

export interface BillInquiry {
  found: boolean;
  inquiryId: number;
  serviceId: number;
  billAmount: string;
  serviceFee: string;
  totalAmount: string;
  billerReference?: string;
  expiresAt: string;
}

export interface TopUpResponse {
  topUp: {
    id: number;
    amount: string;
    paymentMethod: string;
    status: string;
    reference: string;
    createdAt: string;
  };
  wallet: Wallet;
  declineReason?: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: string;
  token?: string;
  body?: unknown;
}

export async function apiRequest<T>(
  path: string,
  { method = "GET", token, body }: RequestOptions = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const result: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const record = asRecord(result);
    const message = record["message"];
    throw new ApiError(
      Array.isArray(message)
        ? message.join(" ")
        : typeof message === "string"
          ? message
          : `Request failed with status ${response.status}.`,
      response.status,
    );
  }

  return result as T;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}
