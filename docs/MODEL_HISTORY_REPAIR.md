# Model history repair — 2026-11-09

## Storage and migration

Migration 0013 adds `model_workspace_pieces` (current state, no event arrays), `model_workspace_events` (immutable event rows), and `model_workspace_receipts` (request hash and committed version). Both piece-key columns use binary collation so case-distinct identities do not collide. Every operation uses the selected tenant database.

Deploy the database migration before this application. Back up each tenant database first. On first model access or mutation, the application locks the project and model job, validates the entire legacy workspace, copies current records and every retained event, then removes only the legacy workspace property from `model_jobs.data`. These operations commit together. Errors roll back all changes; malformed legacy data remains available for operator repair, rather than being silently dropped. Existing settings versions do not change merely because storage changes.

Legacy JSON encoded order within each piece, but no global cross-piece sequence. Conversion preserves every per-piece event in exact order, assigning IDs by stored key order and then original event-array order. New events append under the project lock. Event author, timestamp, fingerprint, work date, attachments and action survive conversion unchanged. Current state is copied directly, preserving rebase and imported-piece reconciliation semantics. Imported model reissues update current fingerprint and label without rewriting historical event fingerprints.

Rollback requires restoring a matching pre-migration database backup with the old application. Do not simply roll back application binaries after legacy JSON has been removed: older versions cannot read normalized state. The application does not discard or expire history.

## API and UI

`model.job` no longer returns historical journals. `model.workspacePieces` uses indexed ID cursors, at most 200 records, and checks the expected model settings version while holding the project lock. The client only exposes a completed state assembly; any intervening version change fails the load instead of mixing snapshots. Queries are keyed by project/version and abort between pages on cancellation. Settings saves omit workspace state entirely; the server does not trust client-provided history.

`model.workspaceHistory` requires project view permission, returns at most 100 events per call, and supports a piece filter. Its initial `throughId` freezes the event ceiling for subsequent export pages, so concurrent appends cannot extend an export indefinitely. The piece panel displays bounded oldest-first pages with first/next navigation. Full-history export includes every retained event, including archived pieces, using this cursor protocol. Export event IDs and `throughId` identify the exact event boundary; the separate current-state object reflects the loaded UI state, not a historical state at that boundary.

`model.workspaceEvent` requires edit permission, a UUID request ID, expected settings version and validated piece fingerprints. Repeating an identical request returns its stored version even after reconnect/restart; changing its actor or inputs with the same UUID fails. New writes append event rows, replace only affected current-state records, bump model version and store the receipt atomically. Browser retry attempts reuse the UUID while the input/version is unchanged. Unrelated concurrent writes still require reload via the existing optimistic conflict UX.

The former 8MB accumulated-journal write ceiling no longer applies. A piece can have more than 200 retained events because the shared event reducer receives only its current state and one new event. Current-state pages contain empty event arrays. No historical truncation is used. Field erection observations remain separate from approved production contributions.

## Verification and limits

Real MySQL 8-compatible disposable loopback server at port 33079; fresh tenant databases generated per suite, all SQL migrations applied, then databases dropped. No customer database is touched. `POSTING_TEST_MYSQL` opts into this suite. Run:

```
node node_modules/vitest/vitest.mjs run server/services/modelHistory.mysql.test.ts server/services/production.mysql.test.ts
```

The first measured history run completed four history tests in 5.04 seconds (6.50 seconds combined process including seven production tests). The >8MB/4,200-event conversion plus ordered export test took 1.67 seconds; the >8MB continuation/202-event piece test took 1.33 seconds. These are local regression observations, not production latency guarantees. Later runs also cover the project-retention guard.

Coverage: exact per-piece migration order, event export pagination and stable ceiling, a second tenant with the same project ID seeing no first-tenant history, rollback leaving legacy JSON intact and no partial rows, concurrent writes, durable receipt replay after closing database connections, tampered retry rejection, continued appends beyond 8MB and 200 events per piece, bounded settings response under 1KB in that fixture, and clean-project versus retained-audit deletion checks. Existing model/drawing/import/workspace and persistence regressions: 104 tests passed (including version-conflict pagination and project-cancellation checks). Production bridge real MySQL: seven tests passed. TypeScript check passed after concurrent onboarding files landed.

Remaining scale bounds are distinct from historical journal transport: the model still materializes drawing geometry/catalog and all current piece summaries in browser memory, and JSON export assembles its final downloadable file in browser memory. Requests are paginated, but these are not a streaming-file exporter or a fully virtualized geometry engine. Legacy conversion is one atomic transaction and can hold the project lock while it runs; perform first access during an appropriate migration window for large tenant workspaces. Administrative CSV export has its own bounded export limits; use the cursor history export for complete retained event access.

