<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## PostgreSQL and Prisma

The Prisma schema is in `prisma/schema.prisma`; migrations are in
`prisma/migrations/`. The repository's Docker Compose file starts PostgreSQL
locally on port 5432. Set `POSTGRES_PASSWORD`, `RABBITMQ_USER`, and a locally
generated strong `RABBITMQ_PASSWORD` in the root `.env` before using Compose;
do not commit database or broker credentials. Changing `POSTGRES_PASSWORD`
for an existing PostgreSQL volume also requires rotating the database role
password.

From the repository root, start the database:

```powershell
docker compose up -d db
```

Then, from `backend`, configure the local Prisma connection and apply the
checked-in migration:

```powershell
npm install
Set-Content .env 'DATABASE_URL="postgresql://paylink:paylink_dev@localhost:5432/paylink?schema=public"'
npx prisma validate
npx prisma migrate dev
npx prisma generate
```

Authentication also requires a `JWT_SECRET` containing at least 32 random
bytes. Generate one with `openssl rand -base64 32` and set it in
`backend/.env` for local runs. Docker Compose reads the repository-root `.env`,
so set it there as well when running the app in Docker. Do not commit either
`.env` file.

Bill Inquiry also requires a dedicated `BILL_INQUIRY_FINGERPRINT_SECRET`
containing at least 32 UTF-8 bytes. Configure it in your local `backend/.env`
or repository-root `.env` when running through Docker Compose. Keep it separate
from `JWT_SECRET` and all biller signing secrets. Use a securely generated local
value or a deployment secret store, and never commit the actual secret value.

## Event workers

The Compose stack runs the Notifications and Reconciliation event consumers as
separate processes. For local development outside Compose, configure the
RabbitMQ connection variables in the backend environment, build the backend,
and run `npm run start:notifications` and `npm run start:reconciliation` in
separate terminals alongside the API. Payment status and reconciliation report
events are stored transactionally in the PostgreSQL outbox before RabbitMQ
publishes them.

## Provisioning the local Admin account

Admin accounts are stored in PostgreSQL. Public registration only permits
Customer and Agent accounts; it cannot create or promote an Admin. Prisma
migrations do not create Admin accounts automatically.

For Docker Compose, copy the root `.env.example` to `.env`. Fill its required
application secrets with generated values. Set `PAYLINK_ADMIN_EMAIL`,
`PAYLINK_ADMIN_NAME`, and `PAYLINK_ADMIN_PHONE`, and provide
`PAYLINK_ADMIN_PASSWORD` from the team's password manager through a secure
out-of-band channel. Do not commit `.env` or paste credentials into source code,
shell commands, or logs. Use the same credentials for each teammate's local
database if they need the same Admin login.

Start the services and apply the checked-in migrations:

```powershell
docker compose up -d --build
```

Run the explicit, one-shot Admin provisioning command:

```powershell
docker compose run --build --rm admin-seed
```

The `admin-seed` Compose profile is not started by normal `docker compose up`.
Provisioning uses the existing Nest `PasswordHasher`. It creates an Admin only
when the configured email is absent. If an active Admin already exists, it
verifies the configured password against its existing hash and reports that no
changes were made. A password mismatch, a non-Admin or inactive account using
the configured email, or a phone-number conflict stops provisioning without
changing existing records. Re-running the command is safe; it never resets or
overwrites an existing Admin password.

For a database started separately, set the same `PAYLINK_ADMIN_*` variables in
the backend process environment and run these commands from `backend` after
configuring `backend/.env` and applying migrations:

```powershell
npm ci
npm run build
npm run db:seed
```

The seed command is explicit and is not run by application startup or by
`prisma migrate deploy`. Teammates have separate local Docker volumes, so each
teammate runs the one-shot command against their own local PostgreSQL database.
This provisions matching local credentials; it does not create a shared
database. For shared production data, configure all clients to use the
authorized shared PostgreSQL deployment and provision its Admin account through
the approved deployment process.

## Authentication API

- `POST /auth/register` accepts `name`, `email`, `phone`, `password` (12 to 128
  characters), and `accountType` (`Customer` or `Agent`). It creates a Basic,
  active account and an empty EGP wallet; Agent accounts also get an agent
  profile.
- `POST /auth/login` accepts `email` and `password`, and returns a 15-minute
  bearer access token with the public account details.
- `GET /auth/me` returns the authenticated account. Send the token in
  `Authorization: Bearer <accessToken>`.

## Notifications API

- `GET /notifications` lists notifications belonging to the authenticated
  account, newest first.
- `PATCH /notifications/:notificationId/read` marks an owned notification as
  read. A notification owned by another account is returned as not found.
- `GET /admin/notifications/failed` lists undelivered notifications; Admin
  access is required.
- `POST /admin/notifications/:id/retry` resets an undelivered notification to
  Pending. The background dispatcher attempts delivery again, with up to three
  retries after the initial attempt.

Completed and failed payment state changes enqueue SMS and push notifications
in the same database transaction. A leased background dispatcher retries
delivery failures without changing payment state. The included
`SimulatedNotificationSender` logs accepted deliveries for local development;
connect real SMS and push providers by replacing that sender before production.

## Admin, Support, and Reconciliation API

The operations endpoints use JWT bearer authentication and enforce role
checks in the service layer. Customer ticket routes are customer-only; Admin
operations require an `Admin` account, while support operations and the staff
ticket inbox allow `Support` or `Admin`.

- `POST /admin/support-accounts` creates an active Support account. It requires
  an Admin bearer token and `name`, `email`, `phone`, and a temporary
  `password` of 12 to 128 characters. The password is hashed with the existing
  `PasswordHasher`; the account and its audit record are written in one
  transaction. The password is never returned or logged. Public registration
  remains limited to Customer and Agent accounts.

- Customers can `POST /support/tickets` with `{"subject":"...","message":"..."}`
  and list or reply to their own tickets with `GET /support/tickets`,
  `GET /support/tickets/:ticketId`, and
  `POST /support/tickets/:ticketId/messages`.
- Support staff and Admins can read the support inbox with
  `GET /admin/support/tickets`, open a conversation with
  `GET /admin/support/tickets/:ticketId`, and reply with
  `POST /admin/support/tickets/:ticketId/messages`. Staff replies are recorded
  in the audit log; inboxes refresh while open.
- `PATCH /admin/customers/:customerId/verification` promotes a customer to
  `Verified`.
- `PATCH /support/accounts/:accountId/status` blocks or unblocks an account
  with `{"status":"Blocked"}` or `{"status":"Active"}`.
- `GET /support/payments?reference=...` searches payments by provider reference.
- `GET /support/payments/:paymentId` returns payment details for support staff.
- `POST /support/refund-requests/:requestId/approve` approves a pending refund.
- `POST /support/refund-requests/:requestId/reject` rejects a pending refund.
- `GET /support/refund-requests` lists up to 100 pending refund requests for
  review.
- `GET /admin/limits` lists payment limits.
- `PATCH /admin/limits/:limitId` updates `dailyLimit`, `minPayment`,
  `maxPayment`, or `isActive`.
- `POST /reconciliation/settlements` accepts
  `{"providerName":"ElectroCo","fileName":"day.csv","rows":[...]}` and creates
  a reconciliation report.
- `GET /reconciliation/reports` lists reconciliation reports.
- `GET /reconciliation/reports/:reportId` reads one report and its differences.
- `GET /admin/audit-logs?page=1&limit=20` lists paginated audit records.
- `GET /admin/dashboard/daily-summary` returns the current UTC/local server
  day's payment, fee, commission, and failure totals.

Admin and support actions are recorded in `AuditRecord`. Payment limits are
stored in `payment_limit` and seeded with the basic 5,000 EGP and verified
30,000 EGP limits. Settlement reconciliation is implemented with repository
services and controller/service separation (layered architecture), role
guards in use cases, DTO parsing, and transactions for settlement/report/audit
writes.

The Admin dashboard includes Support account creation. Support accounts get a
separate staff workspace with customer tickets, payment lookup and account
status management, pending refund review, and reconciliation discrepancy
review. Support can only block or reactivate customer accounts. Send each
temporary password to its user through a separate secure channel.

## Wallet API

All wallet endpoints require the bearer token returned by `POST /auth/login`.

- `GET /wallet` returns the authenticated account's currency and available and
  held balances, computed from signed ledger entries.
- `GET /wallet/transactions` returns a newest-first transaction summary.
- `GET /wallet/ledger` returns the underlying ledger entries. Both list routes
  accept `page` (default `1`) and `limit` (default `20`, maximum `100`).
- `POST /wallet/top-ups` accepts a positive amount and one of the following:
  - `{"amount":"200.00","paymentMethod":"SimulatedCard"}`. The optional
    `simulatedCardResult` is `Approved` by default; `Declined` records the
    declined top-up without changing the ledger balance.
  - `{"amount":"200.00","paymentMethod":"AgentCash","customerAccountId":123}`.
    This requires an Agent token and credits the active customer's wallet.
- `GET /wallet/top-ups/:topUpId` returns a top-up for its wallet owner or the
  authenticated Agent who initiated it.

Successful top-ups, their available-balance ledger credit, and the audit record
are written in one database transaction. A declined simulated card is recorded
and audited but creates no ledger entry.

To create a migration after changing the schema, use
`npx prisma migrate dev --name <migration-name>`. For deployment, use
`npx prisma migrate deploy`. Prisma reads `DATABASE_URL` from `backend/.env`
through `prisma7.config.ts`.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# black-box system test (requires the local API and mock billers to be running)
$ npm run test:system

# test coverage
$ npm run test:cov
```

The black-box test talks to the running API over HTTP only. It exercises
registration/login, all three biller inquiry adapters, wallet funding, payment
and idempotency, ledger/receipt, refunds, notifications, and account/role
isolation, plus customer support ticket creation and ownership. If staff
credentials are configured, it also tests support operations, reconciliation,
and admin read APIs; with Admin credentials it exercises the support inbox and
reply flow. It creates uniquely named customer/agent accounts and financial
test records, so run it only against a disposable or development environment.

The target defaults to `http://127.0.0.1:3000`. To use another local API set
`PAYLINK_SYSTEM_BASE_URL`. Remote targets are blocked unless
`PAYLINK_SYSTEM_ALLOW_REMOTE=true` is explicitly set. Optional credentials:

```powershell
$env:PAYLINK_SYSTEM_SUPPORT_EMAIL = 'support@example.test'
$env:PAYLINK_SYSTEM_SUPPORT_PASSWORD = '...'
$env:PAYLINK_SYSTEM_ADMIN_EMAIL = 'admin@example.test'
$env:PAYLINK_SYSTEM_ADMIN_PASSWORD = '...'
npm run test:system
```

Staff credentials are read from environment variables and are never printed.
Without them, the test still verifies that customer accounts are denied access
to staff APIs, and reports staff success paths as skipped in the test output.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

To add it to this project, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It installs `@nestjs/observe`, wires it into `AppModule` and `main.ts`, and writes the app key and secret into `.env`, which every `nest start` script (`start`, `start:dev`, `start:debug`) then loads. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand:

```bash
$ npm install @nestjs/observe
```

Then follow the [setup guide](https://docs.nestjs.com/observability/sdk) - it takes a single import and an app key.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
