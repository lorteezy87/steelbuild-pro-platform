# SteelBuild Pro

Project management for structural steel erection contractors. One application covers the job from schedule to pay application:

- **Schedule**: CPM engine, Gantt, baselines, look-ahead, readiness checks.
- **Field**: daily reports, timesheets and approvals, deliveries, equipment calendar, encrypted offline field entry.
- **Production**: piece-level erection tracking that posts approved daily-report tonnage into financials, with an audit trail.
- **Money**: schedule of values, pay applications, expenses, labor and equipment rates, job financial summaries.
- **Drawings and model**: drawing register with revisions, markups and offline title-block OCR; IFC/GLB 3D viewer; stair modeling.
- **Lift planning**: lift plans and crane math, plus weight and feet-inch calculators.
- **Logs**: configurable workflows for RFIs, submittals, change orders, NCRs and delay notices.
- **Reporting**: report builder, scheduled reports, dashboards, CSV/Excel export.
- **Integration**: REST API with hashed, rate-limited tokens; outbound webhooks; read-only AI assistant.

## Stack

| Layer          | Technology                                                     |
| -------------- | -------------------------------------------------------------- |
| Client         | React 19, Vite 7, Tailwind 4, Radix UI, wouter, TanStack Query |
| API            | Express 4, tRPC 11, zod                                        |
| Data           | MySQL 8, Drizzle ORM, checked-in SQL migrations (`drizzle/`)   |
| 3D / documents | three.js, web-ifc, pdf.js, pdf-lib, ExcelJS                    |
| Tests          | Vitest; Playwright scripts for browser acceptance              |

```
client/src/   React app (pages/, features/, components/)
server/       Express + tRPC routers, services, schedule engine, security, tenancy
shared/       Domain logic used by both sides (lift math, pay apps, units, steel shapes)
drizzle/      Schema and migrations
scripts/      Local setup, provisioning, backup/restore, load and acceptance checks
docs/         Operating guides (index: docs/README.md); docs/archive/ holds history
```

## Requirements

- Node.js 22 or newer
- pnpm 10.34.9 (pinned in `packageManager`; use Corepack)
- MySQL 8
- Optional, for drawing title-block OCR: Python 3, Pillow, Tesseract (`pnpm setup:ocr`)

## Quick start (local development)

```sh
corepack enable
corepack prepare pnpm@10.34.9 --activate
pnpm install --frozen-lockfile

cp .env.example .env        # then set DATABASE_URL to an empty MySQL 8 database
pnpm db:migrate             # apply checked-in migrations
pnpm dev                    # http://localhost:3107
```

Open the app and create the first administrator (name, email, password of 12+ characters). Only the first account can self-register; administrators add everyone else under Admin → People.

On Windows with WSL, `pnpm setup:local` creates the database, account and `.env` for you. See [docs/LOCAL_EDITION.md](docs/LOCAL_EDITION.md).

## Commands

| Command                     | Purpose                                                       |
| --------------------------- | ------------------------------------------------------------- |
| `pnpm dev`                  | Development server                                            |
| `pnpm build` / `pnpm start` | Production build and server (`dist/`)                         |
| `pnpm check`                | TypeScript, strict, app and scripts                           |
| `pnpm lint`                 | ESLint                                                        |
| `pnpm test`                 | Unit and integration tests                                    |
| `pnpm format`               | Prettier                                                      |
| `pnpm db:migrate`           | Apply checked-in migrations                                   |
| `pnpm db:push`              | Generate a new migration from `drizzle/schema.ts`, then apply |
| `pnpm backup:local`         | Local database and uploads backup                             |

### Database-backed tests

Some suites need a real MySQL server and are skipped by default. Point them at a **disposable** instance only; they create and drop their own schemas:

```sh
POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 pnpm test
```

CI (`.github/workflows/verify.yml`) runs type check, lint, tests and build on Linux and Windows, plus the MySQL suites on Linux.

## Deployment modes

| Mode           | Use                                                                               | Login                                                       | Guide                                                      |
| -------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| Local          | One computer, loopback only                                                       | Password                                                    | [docs/LOCAL_EDITION.md](docs/LOCAL_EDITION.md)             |
| Self-hosted    | One company per deployment on a public HTTPS origin (current production, Railway) | Password                                                    | [docs/RAILWAY_SELF_HOSTED.md](docs/RAILWAY_SELF_HOSTED.md) |
| Shared hosting | Several companies on one server, one database and storage root per company        | OpenID Connect provider ([setup](docs/SIGN_IN_PROVIDER.md)) | [docs/SHARED_HOSTING.md](docs/SHARED_HOSTING.md)           |

The container image (`Dockerfile`) starts through `scripts/start-hosted.sh`, which drops root, takes an encrypted off-site backup when a migration is pending, applies migrations, then starts the server.

Shared hosting can also run as a paid, self-serve service: a control database for the company registry ([docs/CONTROL_PLANE.md](docs/CONTROL_PLANE.md)), a signup flow with wildcard subdomains and recorded acceptance of the legal documents ([docs/SELF_SERVE_SIGNUP.md](docs/SELF_SERVE_SIGNUP.md)), and Stripe subscriptions with plan limits enforced by the server ([docs/BILLING.md](docs/BILLING.md)).

Key environment variables for self-hosted mode: `DATABASE_URL`, `PUBLIC_ORIGIN`, `LOCAL_DATA_DIR`, `SETUP_TOKEN`, and the `BACKUP_*` set for off-site backups. The AI assistant is off until `ANTHROPIC_API_KEY` is set; see [docs/ASSISTANT.md](docs/ASSISTANT.md).

Never commit `.env`, a tenant registry, session secrets, uploads or backups.

## Further reading

- Backups and restore: [docs/RAILWAY_SELF_HOSTED.md](docs/RAILWAY_SELF_HOSTED.md)
- Company isolation and provisioning: [docs/SHARED_HOSTING.md](docs/SHARED_HOSTING.md), [docs/COMPANY_PROVISIONING.md](docs/COMPANY_PROVISIONING.md)
- Offline field work: [docs/OFFLINE_FIELD_WORK.md](docs/OFFLINE_FIELD_WORK.md)
- Production tracking: [docs/PRODUCTION_BRIDGE.md](docs/PRODUCTION_BRIDGE.md)
- Drawings: [docs/DRAWINGS.md](docs/DRAWINGS.md)
- Client conventions: [client/CONVENTIONS.md](client/CONVENTIONS.md)

## License

Proprietary. All rights reserved. See [LICENSE](LICENSE).
