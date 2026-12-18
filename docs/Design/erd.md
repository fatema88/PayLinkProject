# ERD Diagram

```mermaid
erDiagram
    ACCOUNT {
        int account_id PK
        string name
        string phone
        string email
        string password_hash
        string account_type
        string verification_level
        string status
        datetime temporarily_blocked_until
    }

    WALLET {
        int wallet_id PK
        int account_id FK
        string currency
    }

    LEDGER_ENTRY {
        int entry_id PK
        int wallet_id FK
        int payment_id FK
        int top_up_id FK
        string entry_type
        string balance_type
        decimal amount
        datetime created_at
    }

    TOP_UP {
        int top_up_id PK
        int wallet_id FK
        decimal amount
        string payment_method
        string status
        string reference
        datetime created_at
    }
 
    PAYMENT {
        int payment_id PK
        int wallet_id FK
        int service_id FK
        int agent_id FK
        int bill_inquiry_id FK
        string idempotency_key
        decimal bill_amount
        decimal service_fee
        decimal total_amount
        decimal agent_commission
        string status
        string rejection_reason
        string biller_reference
        datetime created_at
    }

    PAYMENT_IDEMPOTENCY {
        int payment_idempotency_id PK
        int customer_account_id FK
        int payment_id FK
        string idempotency_key
        string request_fingerprint
        datetime expires_at
    }

    PAYMENT_STATUS_HISTORY {
        int history_id PK
        int payment_id FK
        string old_status
        string new_status
        datetime changed_at
    }

    PAYMENT_DISPATCH {
        int payment_dispatch_id PK
        int payment_id FK
        string provider_name
        string encrypted_request
        string state
        int submission_attempts
        int status_check_attempts
        datetime next_attempt_at
    }

    BILLER_CALLBACK {
        int callback_id PK
        int payment_id FK
        string external_event_id
        string provider_reference
        string callback_status
        string processing_outcome
        datetime received_at
    }

    BILLER {
        int biller_id PK
        string name
        string status
    }

    SERVICE {
        int service_id PK
        int biller_id FK
        string service_name
        decimal min_amount
        decimal max_amount
        string status
    }

    SERVICE_INPUT_FIELD {
        int field_id PK
        int service_id FK
        string field_name
        string field_type
        boolean is_required
    }

    BILL_INQUIRY {
        int bill_inquiry_id PK
        int customer_account_id FK
        int requesting_account_id FK
        int service_id FK
        decimal bill_amount
        decimal service_fee
        decimal total_amount
        string input_fingerprint
        datetime expires_at
    }

    AGENT {
        int agent_id PK
        int account_id FK
    }

    FEE_RULE {
        int fee_rule_id PK
        int service_id FK
        string fee_type
        decimal fee_value
        decimal min_fee
        decimal tier_threshold
        decimal tier_high_value
    }

    PROMOTION {
        int promotion_id PK
        int biller_id FK
        decimal discount_value
        datetime start_date
        datetime end_date
        boolean is_active
    }

    PAYMENT_LIMIT {
        int limit_id PK
        string verification_level
        decimal daily_limit
        decimal min_payment
        decimal max_payment
        boolean is_active
    }

    REFUND_REQUEST {
        int refund_request_id PK
        int payment_id FK
        int support_account_id FK
        string reason
        string status
        datetime created_at
    }

    AUDIT_RECORD {
        int audit_record_id PK
        int actor_account_id FK
        string action
        string entity_type
        int entity_id
        string reason
        json details
        datetime created_at
    }

    NOTIFICATION {
        int notification_id PK
        int account_id FK
        int payment_id FK
        string channel
        string message
        string delivery_status
        int retry_count
        boolean is_read
        datetime created_at
    }

    OUTBOX_EVENT {
        string id PK
        string event_type
        string aggregate_id
        string deduplication_key
        json payload
        datetime published_at
        datetime next_attempt_at
    }

    RECONCILIATION_EVENT {
        string event_id PK
        string event_type
        string aggregate_id
        json payload
        datetime received_at
    }

    SETTLEMENT_FILE {
        int settlement_id PK
        string provider_name
        string file_name
        string content_hash
        date settlement_date
        json content
        string status
    }

    RECONCILIATION_REPORT {
        int report_id PK
        int settlement_id FK
        string status
        int matched_count
        int mismatched_count
        json differences
    }

    SUPPORT_TICKET {
        int ticket_id PK
        int customer_account_id FK
        string subject
        string status
    }

    SUPPORT_MESSAGE {
        int message_id PK
        int ticket_id FK
        int sender_account_id FK
        string message
    }

    ACCOUNT ||--|| WALLET : owns
    WALLET ||--o{ PAYMENT : used_for
    WALLET ||--o{ LEDGER_ENTRY : contains
    WALLET ||--o{ TOP_UP : receives
    TOP_UP ||--o{ LEDGER_ENTRY : creates
    PAYMENT ||--o{ LEDGER_ENTRY : generates
    PAYMENT ||--|| PAYMENT_IDEMPOTENCY : has
    PAYMENT ||--o{ PAYMENT_STATUS_HISTORY : records
    PAYMENT ||--o| PAYMENT_DISPATCH : dispatches
    PAYMENT ||--o{ BILLER_CALLBACK : receives

    BILLER ||--o{ SERVICE : provides
    SERVICE ||--o{ SERVICE_INPUT_FIELD : defines
    SERVICE ||--o{ PAYMENT : applies_to
    SERVICE ||--o{ FEE_RULE : has
    BILLER ||--o{ PROMOTION : offers
    ACCOUNT ||--o{ BILL_INQUIRY : customer_inquiry
    ACCOUNT ||--o{ BILL_INQUIRY : requesting_user
    SERVICE ||--o{ BILL_INQUIRY : quotes

    ACCOUNT ||--o| AGENT : has_agent_profile
    AGENT |o--o{ PAYMENT : handles

    PAYMENT ||--o| REFUND_REQUEST : may_have
    ACCOUNT ||--o{ REFUND_REQUEST : reviews

    ACCOUNT ||--o{ AUDIT_RECORD : performs
    ACCOUNT ||--o{ NOTIFICATION : receives
    PAYMENT |o--o{ NOTIFICATION : triggers
    ACCOUNT ||--o{ SUPPORT_TICKET : opens
    SUPPORT_TICKET ||--o{ SUPPORT_MESSAGE : contains
    ACCOUNT ||--o{ SUPPORT_MESSAGE : sends
    SETTLEMENT_FILE ||--o{ RECONCILIATION_REPORT : produces
```