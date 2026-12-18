# Sequence Diagram – Refund a Failed or Unknown Payment

```mermaid
sequenceDiagram
actor Customer
participant PP as Payment Processing
participant BI as Biller Integration
participant B as Biller
participant AW as Accounts and Wallet
participant N as Notifications
participant R as Reconciliation

    Note over PP,AW: Precondition: Payment status is SentToBiller and funds are held.

    alt Biller refuses
        B-->>BI: Refuse payment with error code
        BI-->>PP: Forward refusal and error code
    else Biller remains unknown
        R->>PP: Settlement proves no payment was received
    end

    PP->>PP: Map clear failure reason (when applicable)
    PP->>PP: Transition SentToBiller/Unknown -> Failed

    PP->>AW: Request release of held amount

    alt Release successful
        AW->>AW: Release full amount to available balance
        AW->>AW: Record release in wallet ledger
        AW-->>PP: Confirm funds released
        PP->>PP: Update payment status to Refunded
        PP->>N: Send failure reason and payment details
        N-->>Customer: Send SMS and Push failure notice
        PP-->>Customer: Display payment failure and reason in app
    else Release fails
        AW-->>PP: Return database or ledger error
        PP->>PP: Keep payment status as Failed
        Note over PP: Do not mark payment as Refunded
        PP->>PP: Log problem for Support review
    end
```