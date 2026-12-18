# ADR 0002: RabbitMQ and Transactional Outbox

- **Status:** Accepted
- **Date:** 2026-12-18

## Context

The application has no existing broker. Payment state changes and wallet
ledger operations are committed using Prisma transactions. The Notifications
and Reconciliation workers need durable payment lifecycle events.

## Problem

Publishing directly to a broker after committing payment changes can lose
events if the process stops between the database commit and publish. Publishing
before commit can send events for rolled-back changes.

## Considered alternatives

### Synchronous HTTP calls to workers

- **Advantages:** Simple request/response semantics and easy local debugging.
- **Disadvantages:** Provider/worker availability becomes part of the payment
  request path; no durable backlog or independent retry.

### In-process events

- **Advantages:** No new infrastructure and low latency.
- **Disadvantages:** Events are lost on process failure and cannot reach
  independently running consumers.

### RabbitMQ without an outbox

- **Advantages:** Durable queues, acknowledgements, retry routing, and
  decoupled consumers.
- **Disadvantages:** A database commit and broker publish cannot be atomic;
  either ordering can lose or misstate an event.

### RabbitMQ with a transactional outbox

- **Advantages:** Event creation commits atomically with the payment/report
  database changes; publisher confirms and retries preserve delivery.
- **Disadvantages:** Adds an outbox table, a polling publisher, broker
  operations, and at-least-once duplicate delivery.

## Decision

Use RabbitMQ topic exchange `paylink.events` with durable queues, publisher
confirms, delayed retry queues, and dead-letter queues. Write versioned events
to PostgreSQL `outbox_event` in the same transaction as the originating
payment or report change. An outbox publisher leases and publishes pending
rows, retrying failures with backoff.

## Reasons

RabbitMQ is compatible with the existing NestJS/TypeScript and Compose stack
and provides durable broker semantics without requiring a second database or
framework. The outbox closes the database/broker dual-write gap.

## Consequences and trade-offs

- Delivery is at least once: a crash after broker confirmation and before
  updating `published_at` can cause redelivery.
- Consumers must be idempotent by event ID.
- A broker outage does not block payment processing while PostgreSQL remains
  available; events wait in the outbox.
- Notification delivery retries remain distinct from broker-consumer retries.
