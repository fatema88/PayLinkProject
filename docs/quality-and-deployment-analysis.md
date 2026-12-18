# PayLink Quality and Deployment Analysis

## Performance

The implementation uses PostgreSQL row locks, ledger-based balance calculations,
idempotency checks and persisted dispatch leases. The black-box test exercised
100 concurrent requests with one idempotency key and returned one payment ID.
The unit coverage run reports 85.21% line coverage, above the 70% target.

Before a production launch, run a sustained 60-second load test with at least
100 requests/second and record the p95 response time. Keep the mock biller
connections and database pool sized independently, and scale the API workers
before adding more broker consumers.

## Availability

The modular monolith remains available when RabbitMQ is down because payment
database work is independent of broker publication. The outbox retains events
for later publication. Failed payments are not changed by a notification
provider outage. One mock-biller outage affects only its adapter; other biller
payment paths continue. A PostgreSQL outage remains a system-wide availability
boundary in the modular deployment.

Docker Compose health checks cover PostgreSQL, RabbitMQ, the API, frontend,
mock billers and workers. Rollback is `docker compose up -d --build` after
reverting the deployment revision; if a migration is incompatible, restore the
last database volume or migration from the backup, then redeploy the previous
API and worker image tags.

## Modifiability

Adapters, fee strategies, fraud rules and workers are separate modules.
Adding a biller requires a new adapter, factory registration and catalog
configuration; existing payment orchestration should not require provider
branches. ElectroCo v2 fields, piasters and signatures are isolated in its
adapter. Shared configuration is persisted or supplied through environment
variables rather than compiled constants.

## Local deployment

The project can be run from a clean clone with:

```powershell
docker compose up -d --build
npm run test:system
```

The Compose stack includes PostgreSQL, RabbitMQ, three mock billers, the API,
frontend, Notifications worker and Reconciliation worker. Health checks report
readiness and the system test verifies the live API.

## Deployment comparison

| Option | Cost | Scaling | Operational risk |
|---|---|---|---|
| Docker Compose on local VM/team laptop | Lowest; existing hardware and no cloud usage | Vertical scaling and a small fixed container set | VM failure, local power/network loss, manual backups and runner availability |
| IaaS VM with Docker Compose | Low-to-medium; one or more paid instances | Manual vertical scaling or additional self-managed hosts | OS patching, networking, secrets, PostgreSQL/RabbitMQ backups and HA remain the team's responsibility |
| Managed container service | Medium-to-high; pay for instances, load balancing and data services | Managed horizontal scaling and rolling deployment | Less infrastructure work, but higher lock-in and network/configuration complexity |

The local stack is the safest course for the course and demonstration because it
is reproducible and has no cloud cost. A VM is the next step for a stable
internet endpoint. A managed container service is appropriate only after
PostgreSQL, secrets, message broker persistence and observability have managed
offerings selected and cost-tested.
