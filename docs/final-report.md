# PayLink Final Report

## 1. Architecture overview

PayLink is a NestJS modular monolith backed by PostgreSQL and Prisma. The API
owns Accounts and Wallet, Biller Catalog, Payment Processing, Biller Integration,
Fees and Commissions, Fraud Checks, Notifications, Support and Reconciliation
use cases. Docker Compose runs the API and independent Notifications and
Reconciliation workers.

The architecture decision records cover modular-monolith boundaries
([ADR 0001](adr/0001-modular-monolith-and-event-driven-workers.md)), RabbitMQ
plus transactional outbox ([ADR 0002](adr/0002-rabbitmq-and-transactional-outbox.md)),
and shared PostgreSQL with logical ownership
([ADR 0003](adr/0003-shared-postgresql-and-data-ownership.md)).

## 2. Financial correctness

Money is stored as decimal database values and derived by summing ledger entries.
Payment idempotency, wallet row locks, account row locks and database
transactions prevent duplicate charges and negative balances. The payment state
machine restricts every status transition. Unknown payments retain held funds
until callback, retry or settlement evidence proves a final result.

## 3. Patterns and changeability

PayLink applies Adapter, Factory, Strategy, State, Chain of Responsibility and
Observer/event patterns. The complete mapping, AI prompts and critiques are in
[pattern-catalogue.md](pattern-catalogue.md).

ElectroCo, AquaCo and TopUpNet are normalized behind adapters. Adding a biller
or changing an existing protocol requires new integration/configuration code
while payment orchestration remains provider-neutral.

## Change request: ElectroCo v2

The ElectroCo v2 adaptation is isolated to:

- `backend/src/billers/biller-adapters.ts`
- `backend/src/billers/biller-adapters.spec.ts`
- `backend/mocks/billers/server.mjs`
- `backend/mocks/billers/server.spec.mjs`
- `docker-compose.yml`
- `.env.example`

Payment processing, wallet, fraud, notification, fee and reconciliation modules
consume the existing normalized adapter interface and did not need provider
field-name or piaster-format changes.

## 4. Tests and evidence

Current verification:

- Backend: 31 Jest suites, 322 tests passed.
- Coverage: 83.47% line coverage, 83.71% statements, 77.95% branches.
- Frontend: production build passed.
- Docker Compose: API, frontend, database, RabbitMQ and three mock billers
  became healthy.
- Black-box test: end-to-end flow passed against the running Compose stack.

Unit tests cover idempotency, wallet concurrency/duplicates, fraud boundaries,
callback duplication, notification retries, failed hold release and reconciliation
mismatches. The system test exercises 100 concurrent idempotent requests.

## 5. Pipeline and deployment

GitHub Actions builds and tests the backend and frontend, uploads coverage, starts
the full Compose stack, and runs the black-box test. The workflow also provides
a self-hosted main-branch deployment hook for a team laptop or local runner.
Rollback is documented in [quality-and-deployment-analysis.md](quality-and-deployment-analysis.md).

## 6. Lessons from AI-assisted development

AI was useful for generating initial diagrams, DTO/service scaffolding, test
cases and ADR structure. It was also wrong on several financial and protocol
details: held balance could be omitted, JavaScript numbers were proposed for
money, direct RabbitMQ publication could lose events, and broad conditions could
hide rule boundaries. Each risky answer was fixed or rejected and verified by
tests. The [prompt log](prompt-log.md) records prompts, output, verdict and
reason.
