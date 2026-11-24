# Integration review — posting, recovery and reconciliation

Review scope: dailyReports router, dailyPosting helpers/recovery, recompute persistence, schema names and reconcile-daily-postings.ts. This was source review plus the explicitly listed tests below, not a full security audit or deployed acceptance test.

## Concrete race found and repaired

recomputeProject read task quantities and later wrote the entire forecast object, including erectedTons/erectedPieces, whenever any computed field changed. A second approval could commit between read and write, then lose its quantity increment to the stale forecast. Recovery locks individual ledger rows, so they do not serialize different events for the same project.

Repair in recomputePersistence.ts: leaf forecast writes omit authoritative planned/erected quantities and budgetCost; summary quantities remain derived. Task writes compare the original five source quantity values in their WHERE predicate. A missed compare-and-swap throws instead of acknowledging recovery. A final comparison also detects changed original leaf quantities after earlier writes. Recovery failure therefore retains its pending recomputedAt marker. This is not an atomic whole-project forecast: some derived fields can be temporarily stale until retry, new/deleted tasks and non-quantity edits are not fully versioned, and source changes after the final comparison are covered by their own future posting/recompute rather than a global transaction. No claim of general edit/forecast serializability.

Executed validation: four helper regression tests passed; one actual MySQL test passed against a newly created keystone_projection_test_* database on the disposable loopback test server. It used two connections: the second posted a quantity increment, the first attempted the stale projection through the actual Drizzle helper and was rejected, source quantities remained intact, then fresh recomputation succeeded. The disposable schema was dropped. This is a deterministic database interleaving, not a broad load/deadlock test.

## Posting review

All report transitions now lock and reread the report, compare its project to the authorized initial project, and validate allowed transitions. Approval and reopen request IDs replay under that report lock with an action mismatch check. Approval locks task IDs in ascending order before time-entry inserts, and reopen locks progress tasks before its sorted time-entry locking read. This avoids the obvious opposite task/time lock order in these paths. I did not find a concrete remaining deadlock cycle in the reviewed paths; that is not proof that arbitrary concurrent task/financial edits are deadlock-free.

Approval snapshots report inputs and posted time in its transaction; reopen snapshots the removed time and progress and links the newest available approval record. Legacy approvals have no original immutable posting record, so reversesId may be null: the reopen records evidence available now, not invented historical rates. Reopen still deletes all daily-report-sourced time for the report, validates invoiced/locked hours, and subtracts only progress marked posted, clamping task quantities to zero. It does not reconstruct missing/duplicated legacy postings or prove their totals correct. Suspected legacy duplicates and manual quantity adjustments require reconciliation and human review before reversal. No automatic historical correction was introduced.

Post-commit projection failure can make an approve/reopen request return an error although its transactional posting already committed. Retrying with the same request ID avoids reposting; durable recovery is intended to finish the projection. Notifications/activity emissions are still post-commit side effects and are not an exactly-once transactional outbox.

Global administrator privileges remain deliberately installation-wide for ONE company. This is consistent with ISOLATED_PILOT.md and does not make workspace roles company tenancy.

## Read-only reconciliation script

Statically cross-checked SQL names against drizzle/schema.ts: daily_reports(status/id), time_entries(source/sourceId/userId/taskId/timeCodeId/entryDate/hours/costAmount), daily_report_progress(id/reportId/projectId/taskId/posted/tons/pieces), and tasks(id/projectId/kind/erectedTons/erectedPieces) all exist with those physical names. The script starts a repeatable-read, consistent-snapshot READ ONLY transaction, executes SELECT queries, commits and writes a new output file with exclusive creation. No data mutation SQL is present. This review did not execute the script against a live company database.

The findings are suspicion signals: matching crew time may be legitimate, sequence differences can reflect manual/legacy amounts, and the script does not establish a model-stage production bridge. It does not inspect posting-ledger snapshots, orphan equipment/crew, every cross-project time anomaly or all possible corruption. It is evidence gathering, not a complete reconciliation or automatic correction tool.

## Generic local storage regression

Verified receipts keys are receipts/{input.projectId}/... in expenses.ts (not user IDs). Corrected the legacy drawing test fixture to the real drawings/{projectId}/... namespace and added authorization mocking. Twelve local HTTP storage tests passed, including valid authorized drawing fetch, rejected different-project access (403), unknown namespace rejection, signed import behavior and inactive accounts. The project permission guard itself is mocked here; these tests prove route delegation and status behavior, not a live role database matrix.
