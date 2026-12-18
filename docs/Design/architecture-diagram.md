# PayLink architecture

PayLink is a layered modular monolith with independently runnable event
consumers for Notifications and Reconciliation. The React client, NestJS API,
workers, RabbitMQ, and PostgreSQL are run through Docker Compose. The API and
workers share the existing PostgreSQL database through Prisma.

```mermaid
flowchart LR
    CUSTOMER["Customer / staff"]
    WEB["React + Vite web client"]

    subgraph API["NestJS API"]
        CTRL["Controllers, DTO validation, authentication"]

        subgraph MODULES["Application modules"]
            AUTH["Authentication"]
            CATALOG["Biller catalog"]
            INQUIRY["Bill inquiries + fee rules"]
            PAYMENT["Payments + idempotency"]
            FRAUD["Fraud checks<br/>Chain of Responsibility"]
            WALLET["Wallet + ledger"]
            ADAPTER["Biller adapters<br/>Adapter + Factory"]
            NOTIFY["Notifications API + retry worker"]
            OPS["Operations API"]
            RECON["Reconciliation domain module"]
        end

        DISPATCH["Payment dispatch worker"]
        OUTBOX["Transactional outbox publisher"]
        PRISMA["Prisma data access"]
    end

    DB[("PostgreSQL")]
    RABBIT["RabbitMQ<br/>durable topic exchange"]
    H1["Payment dispatch recovery"]
    NOTIFY_WORKER["Notifications event/delivery worker"]
    RECON_WORKER["Reconciliation event consumer"]
    BILLERS["Mock billers<br/>ElectroCo, AquaCo, TopUpNet"]

    CUSTOMER --> WEB --> CTRL
    CTRL --> AUTH
    CTRL --> CATALOG
    CTRL --> INQUIRY
    CTRL --> PAYMENT
    CTRL --> WALLET
    CTRL --> NOTIFY
    CTRL --> OPS
    PAYMENT --> FRAUD
    PAYMENT --> WALLET
    PAYMENT --> ADAPTER
    INQUIRY --> ADAPTER
    ADAPTER --> BILLERS
    OPS --> RECON
    RECON --> PAYMENT
    PAYMENT --> PRISMA
    AUTH --> PRISMA
    CATALOG --> PRISMA
    INQUIRY --> PRISMA
    WALLET --> PRISMA
    NOTIFY --> PRISMA
    OPS --> PRISMA
    RECON --> PRISMA
    DISPATCH <--> PRISMA
    PRISMA --> H1
    H1 --> ADAPTER
    OUTBOX <--> PRISMA
    OUTBOX --> RABBIT
    RABBIT --> NOTIFY_WORKER
    RABBIT --> RECON_WORKER
    NOTIFY_WORKER <--> PRISMA
    RECON_WORKER <--> PRISMA
    PRISMA --> DB
```

Payment state, wallet ledger changes, audit records, and outbox events are
committed in the same PostgreSQL transaction. The outbox publisher uses
RabbitMQ publisher confirms and leases; a crash between publish and marking an
event delivered may cause redelivery, so consumers use event IDs for
idempotency. Notifications consumes payment lifecycle events and writes
notification rows before delivery. Provider failures are isolated from payment
processing and retain the existing three-retry policy.

Settlement uploads and reports remain synchronous through the existing
Operations API and Reconciliation domain module to preserve response
compatibility. Resolution of `Unknown` payments and creation of settlement
reports remain in one database transaction; Payments owns the financial state
transition. The independently runnable Reconciliation consumer stores
payment/report events in its event journal for reconciliation traceability.
The existing database is shared, with logical ownership boundaries; the
architecture deliberately does not split Auth, Wallet, Payments, Support, or
the other modules into microservices.
