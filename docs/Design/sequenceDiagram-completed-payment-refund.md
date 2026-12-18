# Sequence Diagram – Completed Payment Refund

```mermaid
sequenceDiagram
    actor Customer
    participant PP as Payment Processing
    participant AW as Accounts and Wallet
    participant S as Support
    participant N as Notifications
    participant O as Audit / Outbox

    Customer->>PP: Request refund for completed payment
    PP->>PP: Verify payment is owned, completed, and within 30 days

    alt Validation fails
        PP-->>Customer: Reject refund request with clear reason
    else Validation passes
        PP->>PP: Create Pending refund request
        PP-->>Customer: Refund request received
        S->>PP: Review refund request

        alt Support rejects
            PP->>PP: Transition refund request to Rejected
            PP->>O: Record support decision audit event
            PP->>N: Enqueue rejection notice
            N-->>Customer: Refund rejected
        else Support approves
            PP->>AW: Lock payment and wallet
            AW->>AW: Credit the total amount to available balance
            AW->>AW: Create refund ledger entry
            PP->>PP: Transition refund request to Approved
            PP->>O: Record refund and audit data in transaction
            PP->>N: Enqueue approval notice
            N-->>Customer: Refund approved
        end
    end
```

A completed payment itself remains in `Completed` after support approves or
rejects a refund request. Only the `RefundRequest` changes state. The refund
credit is a separate wallet ledger movement.
