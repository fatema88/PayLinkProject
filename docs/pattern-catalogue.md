# PayLink Pattern Catalogue

| Pattern | Problem solved | Repository location | AI/refactoring outcome |
|---|---|---|---|
| Adapter | ElectroCo, AquaCo and TopUpNet use incompatible protocols and response shapes. | `backend/src/billers/biller-adapters.ts` | Accepted with critique: the adapter interface normalizes inquiry, payment and status operations, while biller-specific HTTP, XML and callback logic remains isolated. |
| Factory | Payment processing must select an adapter without provider-specific branches. | `backend/src/billers/biller-adapter.factory.ts` | Accepted after correcting provider-name handling and unsupported-biller errors. |
| Strategy | Fixed, percentage and tiered fee rules need different calculations. | `backend/src/fees/strategies/` and `fee-calculator.service.ts` | Fixed: AI output was adjusted to use `Prisma.Decimal`, half-up rounding and persisted rule values instead of floating-point arithmetic. |
| State | Payments must never move through illegal lifecycle transitions. | `ALLOWED_PAYMENT_TRANSITIONS` in `backend/src/payments/payments.service.ts` | Accepted after adding explicit `Unknown` and terminal-state transitions rather than a permissive status setter. |
| Chain of Responsibility | Fraud rules must stop on the first applicable rejection reason and remain configurable. | `backend/src/fraud/fraud-checks.service.ts` | Fixed: rule order and clear daily/limit/velocity/blocked-account reasons were made explicit and unit-tested. |

A sixth pattern is used for asynchronous retries:

| Pattern | Problem solved | Repository location |
|---|---|---|
| Observer/event | Terminal payment outcomes drive notifications and reconciliation without making those modules part of the payment transaction. | `backend/src/events/`, `backend/src/notifications/`, `backend/src/reconciliation/` |

## Adapter and Factory

**Problem:** provider protocols differ.  
**Before:** provider-specific behavior would be embedded in payment orchestration.  
**AI prompt:** use one normalized adapter interface and a factory for provider selection, preserving protocol-specific code outside payment processing.  
**AI answer:** proposed a provider switch and interface.  
**Critique:** a switch in payment code would not satisfy modifiability and could hide provider details.  
**Final code:** `BillerAdapterFactory` selects an `ElectroCoAdapter`, `AquaCoAdapter`, or `TopUpNetAdapter`; `PaymentsService` calls only normalized methods.

## Strategy

**Problem:** one fee calculator cannot safely represent three fee models.  
**Before:** conditional fee formulas would accumulate into an untestable service.  
**AI prompt:** extract fixed, percentage and tiered calculations as strategies selected from persisted configuration.  
**AI answer:** generated strategies, but initially used JavaScript numbers.  
**Critique:** floating-point arithmetic could produce incorrect money values and persisted fee configuration was ignored.  
**Final code:** strategy implementations use `Prisma.Decimal`; the calculator loads and validates persisted rules, promotions and rounding.

## State

**Problem:** status fields can otherwise be changed directly to arbitrary values.  
**Before:** direct updates could bypass refund, completion and Unknown behavior.  
**AI prompt:** implement an allowed-transition table and transition helper with history and audit.  
**AI answer:** suggested a simple status setter.  
**Critique:** it did not enforce the lifecycle or prevent duplicate terminal transitions.  
**Final code:** `ALLOWED_PAYMENT_TRANSITIONS` is checked inside database transactions before every status change; history is written for accepted transitions.

## Chain of Responsibility

**Problem:** multiple fraud checks must produce one deterministic rejection reason.  
**Before:** payment orchestration would contain account, limit, balance and velocity conditions.  
**AI prompt:** create an ordered chain of account, temporary block, amount, daily-limit and velocity checks.  
**AI answer:** returned a combined condition block.  
**Critique:** combined conditions made rule boundaries and tests ambiguous.  
**Final code:** `FraudChecksService` evaluates named rules in a fixed order and returns the first applicable clear reason.

## Observer/Event

**Problem:** payment completion must notify customers and feed reconciliation without delaying financial completion.  
**Before:** payment code would call notification providers and settlement processing directly.  
**AI prompt:** persist versioned events in a transactional outbox and let independent consumers process them.  
**AI answer:** proposed direct RabbitMQ calls after payment completion.  
**Critique:** direct publishing could lose events after a database commit and couple delivery state to payment success.  
**Final code:** `OutboxService` records events atomically, RabbitMQ workers consume them, and Notification/Reconciliation persistence is independent and idempotent.
