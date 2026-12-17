# PayLink architecture

PayLink is currently a layered modular monolith. The React client and NestJS
API are separate deployable containers; the API modules share one PostgreSQL
database through Prisma.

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
            NOTIFY["Notifications + retries"]
            OPS["Operations + reconciliation"]
        end

        DISPATCH["Payment dispatch worker"]
        NOTIFY_WORKER["Notification delivery worker"]
        PRISMA["Prisma data access"]
    end

    DB[("PostgreSQL")]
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
    OPS --> PAYMENT
    PAYMENT --> PRISMA
    AUTH --> PRISMA
    CATALOG --> PRISMA
    INQUIRY --> PRISMA
    WALLET --> PRISMA
    NOTIFY --> PRISMA
    OPS --> PRISMA
    DISPATCH <--> PRISMA
    NOTIFY_WORKER <--> PRISMA
    PRISMA --> DB
```

Payments, wallet ledger entries, and their audit records are written in
database transactions. Payment dispatches and notification deliveries are
durable database-backed work queues processed by background workers. There is
no message broker or independently deployed backend microservice in the
current implementation.
