# PayLink — Bill Payments & Digital Wallet Backend

PayLink is a backend system designed for bill payments and digital wallet management, structured in Phase 1 as a **Modular Monolith**.

## Core Modules (Phase 1)

- **API / CLI Layer**: Entry point for customers/agents and admin/support operations.
- **Payment Processing**: Orchestrates payment requests, retries, timeouts, and refunds across the payment lifecycle (`Initiated`, `FundsHeld`, `SentToBiller`, `Completed`, `Failed`, `Unknown`, `Rejected`, `Refunded`).
- **Accounts & Wallet**: Manages balances, funds holds, and wallet releases.
- **Biller Catalog**: Maintains supported billers and service metadata.
- **Fraud Checks**: Validates transactions before holding funds.
- **Fees & Commissions**: Calculates applicable transaction fees and commissions.
- **Biller Integration**: Communicates with external/mock billers (such as `ElectroCo`, `AquaCo`, `TopUpNet`, `NetCo`).
- **Notifications**: Sends updates via SMS and push providers.
- **Reconciliation**: Resolves pending/unknown states and settlement mismatches.
- **Audit Log**: Records key system and payment events for traceability.

## Design Documentation

- **Payment Life Cycle State Diagram**: `docs/Design/payment-state-diagram.md`
- **Current Architecture**: `docs/Design/architecture-diagram.md`
- **Architecture Decision Records**: `docs/adr/`
- **Prompt Log**: `docs/prompt-log.md`

## Workflow & Contributing

- Create a feature/design branch from `main` instead of committing directly to `main`.
- Keep design diagrams as source files (`Mermaid` / `PlantUML`) under `docs/Design/` and log AI-assisted steps in `docs/prompt-log.md`.
- Open a **Pull Request** for review before merging into `main`.

## System Test

With the local API and mock billers running, execute the black-box system test
from the repository root:

```powershell
npm run test:system
```

The test writes uniquely named test accounts and transaction records. Use a
development or disposable database; see `backend/README.md` for optional
staff credentials and target configuration.

## Web App

The React/Vite customer app is available at `http://localhost:5173` when the
Compose stack is running. Start or rebuild the stack with:

```powershell
docker compose up -d --build
```

Before starting the stack, set `RABBITMQ_USER` and a locally generated,
strong `RABBITMQ_PASSWORD` in the root `.env` file. Do not commit `.env`; keep
the password in the team's approved secret manager.

For frontend-only development, install its dependencies once with
`npm --prefix frontend install`, then run `npm run frontend:dev` from the
repository root. API calls go through a same-origin proxy to the backend.
