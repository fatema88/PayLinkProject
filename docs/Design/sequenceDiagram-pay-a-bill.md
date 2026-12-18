# Sequence Diagram – Pay a Bill

```mermaid
sequenceDiagram
    actor Customer
    participant PP as Payment Processing
    participant FC as Fraud Checks
    participant AW as Accounts and Wallet
    participant BI as Biller Integration
    participant B as Biller
    participant N as Notifications

    Customer->>PP: Confirm payment
    PP->>PP: Check idempotency key

    alt Duplicate request
        PP-->>Customer: Return previous payment result
    else New request
        PP->>FC: Check payment limits and fraud rules
        FC-->>PP: Validation result

        alt Validation fails
            PP->>PP: Create Initiated attempt
            PP->>PP: Transition Initiated -> Rejected
            PP-->>Customer: Show rejection reason

        else Validation passes
            PP->>AW: Lock wallet and read available balance
            AW-->>PP: Available and held balances
            PP->>AW: Hold total amount and write ledger entry
            AW-->>PP: Funds held successfully

            PP->>PP: Transition Initiated -> FundsHeld
            PP->>PP: Persist dispatch and encrypted request
            PP->>BI: Dispatch payment
            PP->>PP: Transition FundsHeld -> SentToBiller
            BI->>B: Submit payment with unique reference

                alt Payment successful
                    B-->>BI: Success
                    BI-->>PP: Payment confirmation
                    PP->>AW: Capture held funds
                    AW->>AW: Record charge and fee movements
                    PP->>PP: Transition SentToBiller -> Completed
                    PP->>PP: Write terminal event to outbox
                    PP->>N: Enqueue SMS and Push notifications
                    N-->>Customer: Payment receipt (SMS + Push)

                else Timeout
                    BI-->>PP: No response
                    PP->>PP: Transition SentToBiller -> Unknown
                    Note over PP,AW: Keep funds held. No automatic refund.
                    PP-->>Customer: Payment is processing

                    loop Re-query after 1, 5 and 15 minutes
                        PP->>BI: Check payment status
                        BI->>B: Re-query payment status
                        B-->>BI: Payment status
                        BI-->>PP: Status result
                    end

                    Note over PP,BI: Resolve Unknown when biller confirms, refuses, or reconciliation completes.
                end
            end
        end
    end
```