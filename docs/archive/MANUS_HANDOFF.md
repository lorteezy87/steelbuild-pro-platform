# Manus handoff — SteelBuild Pro repair candidate

This is an erection-contractor project management application: React 19/Vite, Express/tRPC, Drizzle and MySQL, with platform OAuth/storage or loopback-only local password/storage mode. It includes schedules, daily reports, timesheets, drawings/models, equipment, workflows and financial reporting.

## Status and authority

This archive is a **repair candidate with opt-in database-per-company shared hosting, not broad-sales certification**. Read the accompanying review archive and docs/*REPAIR.md before continuing. The user authorized local edits/tests/migration preparation only: do not deploy, change production data, send communications, activate live billing or purchase services. Billing remains disabled for the pilot by explicit user instruction. Do not treat historical audit/plan documents elsewhere in this archive as proof of current verification.

## Setup

Use Node.js 22 or newer and pnpm 10.18.0 (packageManager pins this). From the extracted project root:

```sh
corepack enable
corepack prepare pnpm@10.18.0 --activate
corepack pnpm install --frozen-lockfile
node scripts/check-source-paths.mjs
corepack pnpm check
corepack pnpm test
corepack pnpm build
```

Run `corepack pnpm --version` from this project root and confirm 10.18.0. Some desktop hosts override bare `pnpm` with a different major version; use the explicit Corepack invocation above. On a noninteractive CI reinstall, set CI=true. Do not run setup scripts blindly against an existing database. MySQL 8 is the intended backend; MariaDB JSON behavior may differ (historical compatibility scripts exist but are not a substitute for verification).

## Database and migration order

1. Back up the database **and** associated uploads with a tested restore procedure. Stop writes for migration review.
2. Run the read-only reconciliation against the authorized database and save the output privately:
   `pnpm exec tsx scripts/reconcile-daily-postings.ts PRIVATE_REPORT_PATH.json`
3. Review suspected discrepancies. This script does not prove duplicates or correct anything. Existing customer data was not supplied or inspected during repair.
4. Configure DATABASE_URL for the intended isolated database. Review and apply checked-in migrations in journal order using `pnpm db:migrate` (0000 through 0017). Do not use db:push to invent a fresh schema for an established database.
5. Migration 0009 adds posting audit/replay state. It does not rewrite legacy postings. Read docs/archive/POSTING_REPAIR.md for history and recovery limitations.
6. Migration 0010 adds report revisions and durable user-scoped mutation receipts. Migration 0011 adds piece production events and unique linked progress rows. Its explicit binary collation preserves case-sensitive piece identities; do not remove it when regenerating migrations. Both snapshots/journal entries are included. Neither migration backfills fictional links into legacy quantities.
7. Migration 0012 adds transactional operator membership audit records; it does not auto-provision logins or assign legacy rows to companies. Read docs/SHARED_HOSTING.md and docs/SHARED_MIGRATION_PREFLIGHT.md before configuring company databases.
8. If a release must be rolled back after new postings, preserve the new audit table and database backup. Do not drop audit history. Restore database and files together into a separate recovery environment and reconcile before traffic resumes. Code rollback alone does not undo business transactions.

## Runtime modes and environment

Copy `.env.example` to `.env` and replace placeholders privately. Never include real `.env` files in a source archive.

- `DATABASE_URL`: private MySQL connection string; required for business workflows.
- `PORT`: server port; examples use 3107 locally.
- `LOCAL_MODE=true`: loopback-only desktop mode, not multi-user hosted mode.
- `LOCAL_DATA_DIR`: private local upload/session-secret directory. Use a distinct location for each isolated installation. The app creates LOCAL_SESSION_SECRET there; never publish it.
- Hosted mode uses `MANUS_PROJECT_ID`, `MANUS_JWT_SECRET`, `MANUS_OAUTH_API_URL`, `MANUS_OAUTH_PORTAL_URL`, and, where platform services are used, `MANUS_API_URL`, `MANUS_API_KEY`, `MANUS_API_BROWSER_KEY`. Browser/public values are explicitly selected by server/_core/publicConfig.ts. Confirm current Manus service contracts before configuring hosted storage/authentication.
- `OWNER_OPEN_ID` is a privileged global-administrator override. Do not share across customers or use as an implicit support bypass.
- Optional drawing OCR configuration is described by existing setup docs. OCR is not mobile offline synchronization.

For a **new disposable local installation only**, the existing Windows/WSL helper `pnpm setup:local` creates the named local database/account and refuses to overwrite `.env`. Review it first. Otherwise provision your own dedicated empty MySQL database, configure `.env`, and apply migrations. Run `pnpm dev` for development or `pnpm build` then `pnpm start` for production-style local testing. Create the initial local administrator through the loopback browser UI. Hosted authentication requires actual platform configuration; no credentials are bundled.

## What changed

- Resolved Windows ambiguous component/helper import; added source path checks and Windows/Linux CI matrix.
- Serialized daily report transitions and added durable posting/reversal history and request replay protections; consult posting repair notes for executed DB tests and side-effect limitations.
- Financial summary uses approved posted production; missing weights/forecasts are explicit, with regression coverage.
- Hardened webhook destinations/transport and local file project checks; coordinated workers with dedicated-connection advisory locks and corrected daily success marker order.
- Added read-only reconciliation tooling and explicit deployment/verification documentation.
- Added piece-to-report capture with server catalog validation, frozen weights, unique active claims, explicit void/correction history and paginated contribution history. Linked rows survive report edits and follow approval/reversal atomically.
- Added encrypted IndexedDB field reports, labor, equipment, quantities, notes and photos; an offline startup shell; immutable queued operations; durable save/photo receipts; revision conflicts; and encrypted model-capture queue. Legacy plaintext draft writes are retired.
- Preserved sub-hundredth-ton production (e.g. an 8 lb piece is 0.004 short tons) through approval, reversal and financial summaries.
- Added production-aware sequence mutation guards to preserve linked report production. Read docs/PRODUCTION_BRIDGE.md, docs/OFFLINE_FIELD_WORK.md and docs/OFFLINE_SYNC_SERVER.md.

## Remaining work and next safe steps

Shared application hosting now has an explicit database-per-company boundary. Each company requires its own verified hostname, MySQL schema/account, private storage root, session secret and server-validated memberships. All business data, references, settings and integration records live inside that company database. One server may serve multiple configured companies; workspaces are not the boundary. The old single-company mode remains supported when SHARED_HOSTING is false.

Enable shared mode only after reviewing docs/SHARED_HOSTING.md, completing configuration and validating real OAuth/TLS/storage. No live DNS, OAuth provider, customer database or production file store was accessed during this repair. Synthetic cross-company tests are evidence for the implemented boundary, not proof that a particular deployment is configured correctly.

The supported piece-to-report bridge and foreground offline field workflow are implemented. Explicit capture links selected catalog pieces to draft reports; only approval makes production official. Model milestones remain observations. Unknown weights are flagged. Legacy quantity-only reports remain valid; changed identities and overlapping physical steel across independent source systems require operator reconciliation. Do not double-enter linked pieces as manual quantities.

Offline requires initial online enrollment/cache and a built HTTPS/localhost application. Save/queue explicitly, retain the local passphrase, and keep the page open for synchronization. Photos retry whole files up to 8 MiB; there is no background delivery guarantee, chunked upload, offline approval, or full offline 3D viewer. Browser storage eviction remains possible; export important unsynced work securely. Cross-device edits produce visible conflicts, not automatic merges.

Remaining broader release work includes new-company infrastructure provisioning, customer lifecycle/entitlements, representative production load/recovery evidence, real hosted authentication/storage validation and physical iOS/Android field trials. Commitments and activity-based cost-to-complete are not represented fully. Billing remains disabled; do not invent prices or enable billing.

Continue with the review's blockers, maintain meaningful regression coverage, and run the exact packaged checks again after changes. CI is supplied but a workflow file is not evidence that remote CI ran. Consult review logs for executed platform checks. A physical phone/hosted-environment walkthrough, representative load test, full backup-and-file restore drill, tenant isolation suite and hosted authentication verification remain separate release gates.

## Round-two verification commands

The default suite skips explicitly gated MySQL tests. On a **dedicated disposable** MySQL server at 127.0.0.1:33079 set `POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079` before `corepack pnpm test`; tests create isolated schemas. Never point this flag at a company database. Exact observed results are in the review archive.

Browser acceptance uses installed Microsoft Edge and a synthetic fixture. After building, with that same dedicated test server:

```sh
corepack pnpm exec tsx scripts/offline-browser-fixture.ts ../private-browser-fixture
node scripts/offline-browser-check.mjs ../private-browser-fixture/fixture.json ../browser-evidence
```

Use a fresh fixture directory for each run. The fixture contains generated test credentials and must remain outside source/review archives. The browser script starts and stops its own loopback app on port 3111; leave that port free. Browser results use real authentication, MySQL and local file storage; they do not verify hosted services or physical phones. For optional synthetic restore verification see `scripts/repair-restore-drill.mjs` and its explicit opt-in instructions.

## Shared-hosting round

- Added server-owned hostname registry, fail-closed async company context, scoped database pools and startup grant/alias checks. Unknown hosts and cross-company mutation origins are denied.
- Bound sessions to company issuer/audience/ID; active membership is checked on every request. Removed shared-mode first-user, email-link, owner and synthetic cron bypasses.
- Scoped role/calendar/bootstrap/recovery caches, scheduled sweeps and advisory locks.
- Replaced shared-mode public/signed storage with authenticated private disk streams and DB ownership checks. Preserve distinct browser origins for offline vaults.
- Added migration 0012, audited operator membership grant/revoke command, private example registry and read-only legacy migration/file inventory.

Shared environment: SHARED_HOSTING=true, LOCAL_MODE=false, NODE_ENV=production, TENANTS_CONFIG_FILE set to a private absolute registry file, PORT. Per-company variables are documented in docs/SHARED_HOSTING.md; never include real secret values. MySQL schema names must be alphanumeric to avoid wildcard database grants; copy underscored legacy schemas into dedicated safe names after backup/rehearsal. The registry requires a process restart after changes. Billing stays disabled.

For real isolated tests, use the dedicated disposable MySQL server at 127.0.0.1:33079 with POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079, then run the full test suite. The suite creates/drops only synthetic schemas/users; production shared runtime refuses root accounts. After building, `node scripts/shared-host-smoke.mjs ../private-shared-evidence` launches and stops the built server on port 3112 and tests two companies. Keep that port free. Credentials are generated in a temporary directory and cleaned up; do not supply production databases.

Next safe steps: configure real tenant hosts/provider callbacks and narrowly scoped accounts; provision verified identities with `scripts/provision-tenant-member.ts`; run the read-only migration preflight on authorized data; rehearse DB+private-file migration and legacy URL revocation; verify the release matrix on deployment-specific infrastructure. Do not deploy or alter production data without separate authorization. Platform support impersonation is not implemented and remains disabled; there is no hidden global administrator path. Operator membership changes require documented identity verification and audit.

## Round 4 — model history and onboarding

Apply migrations 0013 and 0014 to every company schema before starting this version. Startup now checks all new tables. Read docs/archive/MODEL_HISTORY_REPAIR.md and docs/SHARED-AUTH-OPERATIONS.md. Migration 0013 creates normalized piece state, append-only events, and replay receipts. Legacy journals convert transactionally on first model access; retain database backups before conversion. New writes cannot be read safely by old code: recovery requires a forward fix or coordinated database/files restore, not dropping tables. Migration 0014 creates expiring invitation claims; only explicit company-admin confirmation grants membership. Invitation links are copied, never automatically emailed. OAuth provider email is not treated as verified.

Company administrators use /getting-started to save company details, create the first job, invite teammates, and reach daily reporting. Reviewers and foremen receive role-specific guidance. New company host/database/storage/initial-admin provisioning still requires an operator. Billing remains disabled and no self-service infrastructure provisioning or live subscription enforcement is claimed.

Model history reads use bounded pages and stable export ceilings. State pages reject concurrent-version changes. CSV exports include normalized history and safe invitation metadata, subject to existing 50 MiB/row limits; large organization backups require database/file backup tooling. Jobs with production, model, or invitation audit records cannot be permanently deleted; retain them completed or on hold.

Additional exact checks (disposable database only):
```
# Set POSTING_TEST_MYSQL to an isolated MySQL instance with CREATE DATABASE privilege.
corepack pnpm exec vitest run server/services/modelHistory.mysql.test.ts server/onboarding.mysql.test.ts server/onboarding-oauth.test.ts
```
The repair-review archive records actual executions, measured synthetic loads, browser results, restore results, and gaps. Provider-backed OAuth, real mail delivery, production migration and customer-volume load require separate authorized verification.

## Round 5 — new-company provisioning and measured synthetic capacity

Billing remains disabled. Read docs/COMPANY_PROVISIONING.md and docs/archive/CUSTOMER_LOAD_REPAIR.md. The operator-only plan/apply tool creates a new dedicated schema and restricted runtime account, applies migrations0000–0017, installs an explicitly verified initial administrator with audit, creates private storage and stages a candidate registry. It does not activate the registry, restart/deploy the app, register DNS/OAuth callbacks or enable billing. The input, generated secrets and checkpoint files must remain in protected private storage outside source and upload roots. Do not archive them.

Use the documented private manifest and provide PROVISIONING_ADMIN_DATABASE_URL privately. Run from the extracted project root:
```
corepack pnpm exec tsx scripts/provision-company.ts --plan --manifest ABSOLUTE_PRIVATE_MANIFEST
corepack pnpm exec tsx scripts/provision-company.ts --apply --manifest ABSOLUTE_PRIVATE_MANIFEST
```
A completed retry preserves resources and membership. Conflicting resources or changed inputs fail closed. Interrupted ambiguous DDL requires the documented operator reconciliation; the tool never drops or guesses ownership of resources. Apply in a disposable environment before any separately authorized cutover.

Shared database pools now cap waiting operations100 per company, active connections5, idle retained connections2 after60seconds, and connection establishment10seconds. This does not bound transaction duration. Round 6 adds domain transactions and durable receipts beneath the advisory locks; the locks themselves remain only a coordination optimization. Account for pooled plus dedicated worker connections across all application replicas.

Exact large synthetic load command, against dedicated disposable MySQL33079 only, after building:
```
# Set POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079
node scripts/customer-load.mjs ABSOLUTE_EVIDENCE_DIRECTORY
```
This creates and removes isolated test schemas/accounts; never target customer DBs. See the load guide for bounded duration/concurrency settings and current review for actual measurements. Synthetic testing does not establish a supported customer/user count, production SLA, real-provider readiness or physical-device acceptance. No additional schema migration is required this round.

## Round 6 — worker recovery and longer load evidence

Read docs/archive/WORKER_RECOVERY_REPAIR.md, docs/archive/WEBHOOK_WORKER_REPAIR.md, docs/archive/REPORT_WORKER_REPAIR.md and docs/archive/CUSTOMER_LOAD_REPAIR.md. Apply migrations 0015–0017 in journal order to every company schema before restart; stop old workers first. New worker columns/tables are additive, but mixed versions are unsafe. Keep receipts and attempt history during recovery.

Scheduled reports now have durable occurrence/recipient completion records. Webhooks use leases and conditional acknowledgements with a bounded post-commit acceleration queue. Forecast recovery, SLA effects and bootstrap changes are transactional. Failed projections are quarantined after five failures and can be inspected/retried with the audited operator CLI described in the worker guide. Billing remains disabled.

The load harness defaults to a 600-second synthetic run, with interval latency and memory samples. Use the current review's measured result, including any failed/diagnostic attempts and limitations; test duration alone is not production capacity certification. All webhook failure tests use mock transport, never real messages. Live OAuth/TLS, physical phones, deployment backup policy, real receiver deduplication and production workload matching remain separate gates.

## Round 7 — memory and multi-process recovery

Read docs/archive/ROUND7_REPAIR.md, docs/archive/MEMORY_SOAK_REPAIR.md, docs/MULTI_PROCESS_RECOVERY.md and docs/REPLICA_FAILOVER.md. Billing remains disabled. No new migration follows0017; retain the complete0000–0017 chain. This round adds bounded coordination-connection monitoring and cooperative worker checkpoints, fresh shared-host permission/calendar reads, bounded legacy calendar retention and a nonrecursive missing-default fallback. New isolated verification harnesses exercise longer memory behavior and independent-process recovery. Consult the current repair review for observed results and remaining remote-infrastructure gaps; do not infer broad-sales readiness from a local soak.
