# Daily report posting repair

The subsequent offline synchronization and model-contribution work supersedes the offline limitations below; see OFFLINE_SYNC_SERVER.md and the production bridge documentation for the current contracts. Earlier test counts here describe the original repair checkpoint.

## Delivered behavior

Every existing-report write (save, submit, approve, reject, reopen, remove) acquires the daily_reports row with SELECT FOR UPDATE and checks current state inside its transaction. Save replaces child rows atomically. Approval reads child rows and rates inside the transaction, locks task rows in ascending ID order, then writes time entries, progress, status, and immutable posting evidence together. Reopen locks report, tasks, and time entries, refuses invoiced hours, and atomically removes active posted entries/reverses quantities while retaining their full snapshots. Repeated progress lines accumulate correctly in both directions.

The additive 0009 migration creates daily_report_postings. Each approval/reversal records actor, report snapshot, quantities, time-entry IDs/rates/amounts, request key, and reversal linkage. Approval also snapshots crew and equipment. History survives draft deletion. Legacy approved reports can reopen with reversesId null because no historical approval snapshot can be reconstructed reliably.

approve/reopen accept optional UUID requestId. A repeated key for the same report/action returns success without applying again, including after later lifecycle transitions. Reusing a key for another action is rejected. New actions must use a new key. Existing unkeyed clients are protected from double posting by state/row locks, but receive an invalid-state error on retry after success. The current UI does not persist these keys; offline synchronization is not implemented.

recomputedAt is a durable pending projection marker committed with posting. The recovery worker claims pending rows with SKIP LOCKED; failures retain pending work. Router calls also drain this backlog, including keyed retries. Scheduled jobs retry independently. Recompute uses current ledgers and may repeat after a crash. This is not a durable notification/webhook outbox: emit/notify/activity remain postcommit best effort and may be lost on failure or skipped after a keyed replay. Operational monitoring and retry of projections are included, not exactly-once external delivery.

## Executed checks

- Windows Node + actual isolated WSL MySQL 8.4.11, InnoDB, localhost port 33079.
- 10 database tests + 4 state-machine tests pass. Real DB tests call the actual daily report router and actual Drizzle transactions; bootstrap, authorization, events, and recompute are mocked. These tests prove posting transaction behavior, not whole application authorization or projection concurrency.
- Competing approval; keyed approval/reopen/reapproval replay; approval/reversal journal failure rollback; invoiced refusal; legacy reversal; repeated reopen refusal; approval/reject race; projection failure backlog/retry; read-only reconciliation; and 20 synthetic reports at concurrency 5 are covered.
- Bounded synthetic load quantities/time counts are checked and recorded in SYNTHETIC_POSTING_LOAD.json. This is not a production capacity test.
- The coordinator's read-only reconciliation tool ran against a synthetic approved fixture. SYNTHETIC_POSTING_RECONCILIATION.json contains only fixture data and has empty discrepancy arrays.
- To establish the regression, the original provided ZIP was extracted to a separate baseline directory. The earlier six-test DB suite failed four tests against it; both concurrent approvals succeeded. The repaired suite passes. Initial helper-first test failed only because the new helper module did not exist; that initial failure alone was not concurrency evidence.
- tsc --noEmit passed after the core repair; coordinator runs final full-tree checks.

## Reproduction

Install dependencies using the committed lockfile. Tests do not use DATABASE_URL. Supply POSTING_TEST_MYSQL pointing only to a disposable MySQL server whose account can create/drop test databases. Each test suite creates keystone_posting_test_<timestamp>, applies all SQL migrations to it, and drops only that newly created database on completion. It never migrates existing customer databases.

PowerShell:

```powershell
$env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
pnpm exec vitest run server/services/dailyPosting.mysql.test.ts server/services/dailyPosting.test.ts
```

Without POSTING_TEST_MYSQL the database suite is explicitly skipped. Optional POSTING_TEST_EVIDENCE and POSTING_TEST_LOAD_EVIDENCE paths write synthetic reconciliation/load evidence only.

The isolated instance used here was initialized inside WSL with no existing data directory. Equivalent setup, choosing an unused directory and port:

```sh
mkdir -p /tmp/keystone-posting-test
mysqld --initialize-insecure --datadir=/tmp/keystone-posting-test --log-error=/tmp/keystone-posting-test/init.log
mysqld --no-defaults --datadir=/tmp/keystone-posting-test --socket=/tmp/keystone-posting-test/mysql.sock --port=33079 --bind-address=127.0.0.1 --mysqlx=0 --pid-file=/tmp/keystone-posting-test/mysql.pid --log-error=/tmp/keystone-posting-test/server.log --daemonize
# After all isolated tests finish:
mysqladmin --socket=/tmp/keystone-posting-test/mysql.sock -u root shutdown
```

The empty root password is only for this ephemeral loopback-bound instance. Never apply this setup to an existing data directory or deployed server.

## Migration and limits

0009_daily_posting.sql is additive; no backfill or destructive correction runs. 0009_snapshot.json was generated from the current schema in an isolated output directory and links to 0008; the migration journal registers 0009. Apply through the normal authorized backup/migration procedure before using these endpoints. Production migration/restore has not been performed.

Posting reads and share-locks the organization time-lock setting in the same transaction. Rates are also read through that transaction. Task totals still include legacy/manual adjustments: this repair does not prove historical correctness or invent a model-piece-to-production bridge. Notifications/webhooks lack a durable outbox, and all callers that mutate authoritative time/progress must respect ledger ownership; this suite does not prove unrelated routes do so. Save serialization is not a revision conflict protocol or durable offline idempotency. Full production load, customer reconciliation, UI concurrency, and deployed backup/restore acceptance remain separate checks.
