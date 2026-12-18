# ADR 0001: Modular Monolith with Event-Driven Workers

- **Status:** Accepted
- **Date:** 2026-12-18

## Context

PayLink is a NestJS modular monolith using PostgreSQL and Prisma. The existing
business modules share one database, and the payment lifecycle and settlement
workflow have financial side effects that depend on database transactions.
The project brief calls for evolving Notifications and Reconciliation without
turning the whole application into microservices.

## Problem

Notifications must be isolated from provider availability, and reconciliation
needs an independently runnable event consumer, while payment and settlement
behavior and APIs remain compatible.

## Considered alternatives

### Keep all processing in the application process

- **Advantages:** No broker or extra service lifecycle; straightforward
  transaction management.
- **Disadvantages:** Notifications and reconciliation event processing share
  API deployment and resource limits; no durable cross-process event flow.

### Split every domain into microservices

- **Advantages:** Independent deployment and scaling for every module.
- **Disadvantages:** Adds network and data-consistency boundaries to financial
  workflows, duplicates infrastructure, and exceeds the project scope.

### Keep the modular monolith and add focused event workers

- **Advantages:** Preserves module boundaries and payment transactions while
  allowing Notifications and Reconciliation consumers to run independently.
- **Disadvantages:** The workers share the current PostgreSQL schema and need
  explicit ownership rules, event idempotency, and operational monitoring.

## Decision

Keep the main PayLink API as a Modular Monolith. Add independent Notifications
and Reconciliation worker processes, connected through RabbitMQ. Keep the
existing settlement HTTP API synchronous and delegate its business logic to a
Reconciliation module within the main application.

## Reasons

This is the smallest change that meets the event-driven evolution requirement
without changing payment, wallet, settlement, or frontend authentication
contracts. It avoids introducing distributed financial transactions.

## Consequences and trade-offs

- The main API, workers, PostgreSQL, RabbitMQ, and existing mock billers run
  through Docker Compose.
- Reconciliation events are consumed and journaled independently, while
  settlement matching stays synchronous for API compatibility.
- Workers scale independently, but the shared database remains a
  single-deployment and capacity boundary.
- RabbitMQ delivery is at least once, not exactly once.
