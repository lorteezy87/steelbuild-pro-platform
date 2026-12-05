# Architecture overview

As of 2026-11-30. Detail and history: `../HANDOFF.md`. Hosting detail: `../SHARED_HOSTING.md`.

## What it is

Project management for structural steel erectors: schedule (Gantt, look-ahead, baselines), daily
field reports with approval and posting, time and expenses, schedule of values and pay
applications, drawings and revisions, deliveries, lift plans, a 3D piece model with verification
and erection tracking, offline field work, an assistant that answers from job data.

## Stack

| Layer      | Choice                                                                       |
| ---------- | ---------------------------------------------------------------------------- |
| Client     | React 19, Vite 7, Tailwind 4, TypeScript. One single-page app.               |
| API        | Node 22, Express 4, tRPC 11 (typed end to end), a small REST API with tokens |
| Data       | MySQL 8 through Drizzle. 87 tables, 30 checked-in migrations.                |
| Files      | S3-compatible object storage (Cloudflare R2), reached only through the app   |
| Sign-in    | WorkOS (OpenID Connect). No passwords are stored by the hosted service.      |
| Billing    | Stripe subscriptions and customer portal; signed webhook                     |
| Hosting    | Railway: two identical app processes, no local disk, rolling deploys         |
| Monitoring | Sentry (errors), request statistics in the control database, uptime check    |

Size: about 161,000 lines of TypeScript outside tests; 208 test files.

## Tenancy

- **One database and one restricted database account per company.** The company is chosen by
  hostname (`<company>.<domain>`) before any application code runs. A request can only reach the
  database its hostname maps to.
- A separate **control database** holds the company registry: hostnames, plan, subscription state,
  accepted agreements, and each company's connection settings, sealed with a key held outside the
  database.
- Files are stored under a per-company prefix and served only through the app after the same
  permission checks as the data.
- Sign-up is self-serve: it creates the database, account and tables, registers the hostname and
  starts a trial (`../SELF_SERVE_SIGNUP.md`).

## Request path

Browser → Railway edge → either app process → hostname resolved to a company → session checked →
per-procedure privilege check scoped to the job in the request → that company's database.

## Operating it

- **Deploy:** push to `main`; CI must pass; Railway rolls both processes. Migrations run per
  company at start, after a forced backup.
- **Either process can die** without losing work: sessions, rate limits, background work and
  recovery are in the databases, not in memory (`../REPLICA_FAILOVER.md`,
  `../MULTI_PROCESS_RECOVERY.md`).
- **Operator tool:** `node dist/control.js` — list, suspend, plan, backups, restore, files, traffic,
  orphan check, delete company (`../CONTROL_PLANE.md`). It never prints a secret.
- A single-company self-hosted edition and a local desktop edition run from the same code
  (`../LOCAL_EDITION.md`).

## What would need work at larger scale

| Limit                                              | When it matters        | Path                                                                                                        |
| -------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| One MySQL server holds every company's database    | Tens of companies      | Larger instance, then spread companies across servers; the registry already stores a connection per company |
| Migrations run company by company at start         | Around 50 companies    | Run them as a separate job before the roll                                                                  |
| Uploads travel through the app as JSON (50 MB cap) | Large model files      | Direct-to-bucket uploads                                                                                    |
| 66 table links without a database foreign key      | Any data-quality audit | Add in groups, as done for the first 103                                                                    |
