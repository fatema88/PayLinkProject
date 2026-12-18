import type { PaymentStatus } from '../../generated/prisma/enums';

export const PAYMENT_STATUS_CHANGED_EVENT =
  'paylink.payment.status-changed.v1';
export const RECONCILIATION_REPORT_CREATED_EVENT =
  'paylink.reconciliation.report-created.v1';

export interface EventEnvelope<TPayload = unknown> {
  id: string;
  type: string;
  version: 1;
  occurredAt: string;
  aggregateType: string;
  aggregateId: string;
  payload: TPayload;
}

export interface PaymentStatusChangedPayload {
  paymentId: number;
  oldStatus: PaymentStatus;
  newStatus: PaymentStatus;
}

export interface ReconciliationReportCreatedPayload {
  settlementId: number;
  reportId: number;
  status: string;
  matchedCount: number;
  mismatchedCount: number;
}
