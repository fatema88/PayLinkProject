# PayLink Architecture Views

This document describes the implemented architecture and the intended
evolution of Notifications and Reconciliation. It uses the repository's
actual NestJS modules, Docker targets, PostgreSQL database, Prisma data access,
and RabbitMQ configuration.

## 1. Logical / Component View

**Purpose:** Show the internal structure and module boundaries of PayLink.

Source: [logical-component-view.puml](logical-component-view.puml)

PayLink is a layered modular monolith. The NestJS API contains controllers,
DTO validation, Swagger/OpenAPI configuration, Authentication, Biller Catalog,
Bill Inquiries, Fees and Promotions, Fraud Checks, Payments, Wallet and Ledger,
Notifications, Operations, Support, and Reconciliation modules. Business
modules use `PrismaService` for database access; they do not have independent
databases or deployed microservice processes.

Payment and Inquiry flows use `BillerAdapterFactory` and provider-specific
adapters for ElectroCo, AquaCo, and TopUpNet. The Docker Compose mock billers
are external process boundaries from the application.

The Notifications and Reconciliation workers are implemented as separate
Docker targets and application contexts:

- `paylink-notifications` runs `notifications.main.ts`.
- `paylink-reconciliation` runs `reconciliation.main.ts`.

They are process-level event consumers. They remain connected to the shared
PostgreSQL database and therefore do not constitute fully independent
microservices with separate data ownership.

Important dependencies:

- Payments coordinates Fraud Checks, Wallet, Biller Adapters, and the dispatch
  and outbox infrastructure.
- Bill Inquiry uses Fees and an adapter before persisting a quote.
- Wallet owns ledger-backed hold, capture, and hold-release operations.
- Reconciliation can use the synchronous Operations/Reconciliation module and
  also consume event data in the separate worker.
- The main API and workers communicate asynchronously through RabbitMQ.

## 2. Runtime / Process View

**Purpose:** Show important execution interactions, state changes, and
transaction boundaries.

Source: [runtime-process-view.puml](runtime-process-view.puml)

The runtime view contains three scenarios:

### A. Successful Bill Payment

1. The API authenticates the request and validates payment DTO fields.
2. `PaymentsService` checks idempotency, the valid bill inquiry, limits, fraud
   checks, and available balance.
3. `WalletService` holds the total amount using signed ledger entries.
4. The payment transitions from `Initiated` to `FundsHeld`, then is persisted
   with a `PaymentDispatch` record.
5. `PaymentDispatch` uses the provider adapter and mock biller.
6. A confirmed result transitions the payment to `Completed`, captures the held
   funds, and records status history and an outbox event.

Callbacks, status re-query, and settlement evidence can also resolve accepted or
unknown payments.

### B. Failed Payment and Hold Release

When a biller refuses a payment or a confirmed failure is returned:

1. The payment transitions to `Failed`.
2. `WalletService` releases the held amount with one ledger debit from `Held`
   and one ledger credit to `Available`.
3. The payment transitions to `Refunded`.
4. A terminal status event is written to the outbox.

This hold release is not the same as a customer refund request for an already
completed payment. A completed payment remains in `Completed`; its refund
request is separately approved or rejected by Support.

When the biller does not answer or outcome evidence is incomplete, the payment
becomes `Unknown`. Its funds remain held and are not automatically released.
The dispatch recovery schedule re-queries status after 1, 5, and 15 minutes;
settlement or callback evidence can later resolve it.

### C. Asynchronous Communication

`OutboxService` writes versioned status/report events transactionally with the
payment or reconciliation change. It polls `outbox_event`, uses a 30-second
lease and publisher-confirm delivery, and retries broker publication with
backoff.

RabbitMQ uses the actual configured infrastructure:

- Topic exchange: `paylink.events`
- Retry exchange: `paylink.retry`
- Dead-letter exchange: `paylink.dead`
- Notifications queue:
  `paylink.notifications.payment-events.v1`
- Reconciliation queue:
  `paylink.reconciliation.events.v1`
- Event types:
  `paylink.payment.status-changed.v1`
  `paylink.reconciliation.report-created.v1`

RabbitMQ consumer handlers retry processing up to 3 times. The retry queue
delays messages for 5 seconds before routing back to the event exchange.
Messages exceeding the consumer retry limit are sent to the queue-specific dead
queue. Notification delivery retries remain separate from RabbitMQ handling.

## 3. Deployment / Physical View

**Purpose:** Show containers, infrastructure, ports, persistent volumes, CI,
and deployment relationships.

Source: [deployment-physical-view.puml](deployment-physical-view.puml)

Docker Compose implements the following deployment nodes:

- `paylink-app`: NestJS API on port 3000.
- `paylink-frontend`: React/Vite application on port 5173.
- `paylink-notifications`: standalone Notifications worker.
- `paylink-reconciliation`: standalone Reconciliation worker.
- `paylink-db`: PostgreSQL 17 on port 5432.
- `paylink-rabbitmq`: RabbitMQ 4 with AMQP port 5672.
- `paylink-electroco`: ElectroCo mock on port 4100.
- `paylink-aquaco`: AquaCo mock on port 4200.
- `paylink-topupnet`: TopUpNet mock on port 4300.

Persistent volumes are `postgres_data`, `rabbitmq_data`,
`electroco_payment_data`, `aquaco_payment_data`, and
`topupnet_payment_data`.

The API container applies Prisma migrations before starting. Workers share
PostgreSQL and RabbitMQ. The Frontend uses a same-origin proxy configured by
`VITE_API_PROXY_TARGET`.

GitHub Actions builds and tests the backend/frontend, runs mock-biller tests,
applies migrations, runs e2e and coverage suites, builds Docker Compose, runs
the black-box system test, and uploads the coverage artifact. The workflow also
contains a `self-hosted` main-branch deployment job that runs Compose, verifies
`/health`, and documents rollback. It does not deploy to a cloud environment.

## Current Implementation Versus Intended Target

| Area | Current implementation | Intended or accepted evolution |
|---|---|---|
| Main application | NestJS layered modular monolith | Keep as modular monolith |
| Notifications | API module plus separate Docker worker | Continue event-driven worker evolution |
| Reconciliation | Synchronous module/API plus separate event consumer | Continue event-driven worker evolution |
| Database | Shared PostgreSQL 17 with Prisma | Shared schema remains accepted for current scope |
| Broker | RabbitMQ 4 with outbox, retry, and dead exchanges | Durable at-least-once event communication |
| Deployment | Docker Compose and a self-hosted local runner | No cloud deployment implemented |

## Discrepancies and Assumptions

1. **Database discrepancy:** The project documentation asked for SQL Server in
   one prompt, but the actual repository uses PostgreSQL in Prisma, Docker
   Compose, environment variables, and CI. This document therefore represents
   PostgreSQL as implemented and does not add SQL Server.
2. **No cloud deployment:** The GitHub Actions workflow has no cloud provider,
   managed container service, or infrastructure deployment step.
   `deploy-locally` is a main-branch self-hosted runner job.
3. **Shared database:** Notifications and Reconciliation are separate processes,
   but they share PostgreSQL rather than owning separate databases.
4. **Settlement processing:** Settlement upload/reporting is currently also
   synchronous through the Operations/Reconciliation API. The event consumer
   journals events separately and does not replace the synchronous report flow.
5. **Notification provider:** Notification delivery uses a simulated sender
   implementation. Real SMS and push providers are not implemented.
6. **Mock billers:** The three mock services are deployed by Compose. NetCo
   batch integration is not represented because it is optional and not
   implemented in the deployment.
