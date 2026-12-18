# ADR 0003: Shared PostgreSQL with Logical Data Ownership

- **Status:** Accepted
- **Date:** 2026-12-18

## Context

PayLink already uses PostgreSQL and Prisma with relational transactions across
Payments, Wallet, Notifications, Operations, and settlement data. Existing
financial records must remain intact, and Unknown payment resolution must stay
atomic with its wallet, audit, and report effects.

## Problem

The new workers need persistence, but moving data to independent databases
would introduce distributed consistency and migration requirements that are
not necessary for the requested scope.

## Considered alternatives

### Separate database per worker/service

- **Advantages:** Strong physical isolation and independently managed schemas.
- **Disadvantages:** Requires data replication or synchronous cross-service
  calls, complicates transactions, and risks stale reconciliation/payment
  state.

### Shared PostgreSQL with unrestricted cross-module writes

- **Advantages:** Reuses current infrastructure and permits simple joins.
- **Disadvantages:** Weakens boundaries and makes ownership unclear.

### Existing PostgreSQL with logical ownership boundaries

- **Advantages:** Preserves migrations and financial atomicity while making
  each table's write owner explicit.
- **Disadvantages:** Services still share database availability and must
  coordinate schema migrations.

## Decision

Keep the existing PostgreSQL database and Prisma migration strategy. Payments
owns payment status and wallet-affecting transitions; Wallet owns ledger and
balance operations; Notifications owns notification records and delivery
state; Reconciliation owns settlement files, reports, and its received-event
journal. The outbox is written only as part of the originating domain
transaction.

## Reasons

This preserves existing data and schema relationships and allows the current
`Unknown` settlement resolution, wallet updates, payment history, audit entry,
report, and event to commit or roll back together.

## Consequences and trade-offs

- The database remains a shared operational dependency; services are not
  database-isolated microservices.
- Database migrations remain centrally applied by the API container before
  workers start.
- Reconciliation invokes the existing Payments lifecycle operation within
  the shared transaction instead of duplicating financial logic.
- Future database separation requires a new ADR and a migration/consistency
  plan before implementation.
