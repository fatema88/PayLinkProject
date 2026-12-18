```mermaid
classDiagram
direction TB

class Account {
  id: int
  name: string
  phone: string
  email: string
  accountType
  verificationLevel
  status
  temporarilyBlockedUntil
}

class AccountType {
  <<enumeration>>
  Customer
  Agent
  Admin
  Support
}

class Wallet {
  id: int
  currency: string
  +getAvailableBalance()
  +getHeldBalance()
}

class LedgerEntry {
  id: int
  balanceType: string
  entryType: string
  amount: Decimal
  createdAt: datetime
}

class Biller {
  id: int
  name: string
  status
}

class Service {
  id: int
  serviceName: string
  minAmount: Decimal
  maxAmount: Decimal
  status
}

class ServiceInputField {
  fieldName: string
  fieldType: string
  isRequired: boolean
}

class BillInquiry {
  id: int
  billAmount: Decimal
  serviceFee: Decimal
  totalAmount: Decimal
  inputFingerprint: string
  expiresAt: datetime
}

class Payment {
  id: int
  billAmount: Decimal
  serviceFee: Decimal
  totalAmount: Decimal
  agentCommission: Decimal
  status: PaymentStatus
  idempotencyKey: string
  billerReference: string
  +transitionTo()
}

class FeeRule {
  feeType
  feeValue: Decimal
  minFee: Decimal
  tierThreshold: Decimal
  tierHighValue: Decimal
}

class RefundRequest {
  id: int
  amount: Decimal
  reason: string
  status: RefundRequestStatus
}

class FraudChecksService {
  +evaluateAccount()
  +evaluateAmountLimit()
  +evaluateDailyLimit()
  +evaluateVelocity()
}

class BillerAdapter {
  <<interface>>
  +inquire()
  +submitPayment()
  +getPaymentStatus()
}

class BillerAdapterFactory {
  +forBiller()
}

class FeeStrategy {
  <<interface>>
  +calculate()
}

class PaymentDispatch {
  state
  encryptedRequest
  submissionAttempts
  statusCheckAttempts
  nextAttemptAt
}

class Notification {
  channel
  deliveryStatus
  retryCount
  message
}

class AuditRecord {
  actorId: int
  action: string
  entityType: string
  entityId: int
  reason: string
  details: JSON
  createdAt: datetime
}

class SettlementFile {
  providerName
  fileName
  settlementDate
  content: JSON
}

class ReconciliationReport {
  status
  matchedCount
  mismatchedCount
  differences: JSON
}

class OutboxEvent {
  eventType
  aggregateId
  payload: JSON
  publishedAt
}

Account "1" --> "0..1" Wallet
Wallet "1" *-- "0..*" LedgerEntry
Biller "1" *-- "1..*" Service
Service "1" *-- "1..*" ServiceInputField
Service "1" o-- "0..*" FeeRule
Service "1" o-- "0..*" BillInquiry
Wallet "1" --> "0..*" Payment
Account "1" --> "0..*" BillInquiry : owns/requested
Payment --> BillInquiry
Payment --> Service
Payment "1" --> "0..*" LedgerEntry
Payment "1" --> "0..1" RefundRequest
Payment "1" --> "0..1" PaymentDispatch
Payment "1" --> "0..*" Notification
Payment "1" --> "0..*" LedgerEntry
Account "1" --> "0..*" AuditRecord
Account "1" --> "0..*" Notification
SettlementFile "1" --> "0..*" ReconciliationReport
BillerAdapterFactory --> BillerAdapter
FeeStrategy --> FeeRule
Payment ..> FraudChecksService
OutboxEvent ..> Payment
OutboxEvent ..> ReconciliationReport

class PaymentStatus {
  <<enumeration>>
  Initiated
  FundsHeld
  SentToBiller
  Completed
  Failed
  Unknown
  Rejected
  Refunded
}

class LedgerEntryType {
  <<enumeration>>
  TopUpCredit
  PaymentHold
  HoldRelease
  PaymentCharge
  CommissionCredit
  RefundCredit
}

class RefundRequestStatus {
  <<enumeration>>
  Pending
  Approved
  Rejected
}

```