# Background-worker recovery

Billing remains disabled. No deployment or external message delivery was performed. The real database tests use disposable MySQL databases; webhook transport is mocked.

## Correctness boundaries

| Work                            | Durable boundary and recovery                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Webhook delivery                | Database-time lease, unique claim token, attempt consumed before transport, conditional completion. Stale or expired workers cannot acknowledge a replacement claim. Five attempts, then visible failed delivery. Stable delivery ID allows receiver deduplication.                                                                                                      |
| Scheduled report                | Durable occurrence and per-recipient receipts. Snapshot, notification, metadata and receipt commit together under the occurrence token and schedule revision. Five incomplete attempts pause the schedule; editing/re-enabling starts an explicit new revision. A crash after the final recipient receipt permits completion-only recovery without duplicate generation. |
| Projection after daily approval | Task/project forecast, day snapshot, formulas and receipt acknowledgement share one database transaction and connection. Connection loss rolls everything back. Failed rows wait at least 60 seconds; after five failures they are quarantined for operator review. Other receipts continue.                                                                             |
| SLA workflow                    | Lock and reread the item; commit state, event, activity, notification and queued webhook together. A failed item rolls back and logs an error; other items continue. It remains eligible at the next sweep after its underlying configuration/data problem is repaired.                                                                                                  |
| Notification digest             | Existing transactional day claim and notification remain the duplicate-prevention boundary.                                                                                                                                                                                                                                                                              |
| Bootstrap                       | Guard row, defaults and version marker share a transaction; an advisory-lock connection is not the correctness boundary.                                                                                                                                                                                                                                                 |

The scoped transaction helper makes every participating helper's db() call use the same transaction. It rejects company changes and closed transaction contexts. Post-commit dispatch is detached from that context, restores the server-selected company and uses a bounded acceleration queue (four active, 100 waiting). Overflow remains pending in the durable outbox for the poller.

The outer scheduled-sweep advisory lock reduces redundant work. If it disappears, domain transactions and receipts still control business effects. Up to four company sweeps run concurrently so one slow company does not block the entire company list. This is not a general-purpose distributed queue for arbitrary future callbacks: new workers must implement their own durable/atomic boundary.

## Operators and failed projections

A committed daily-report approval now returns success even if its derived forecast refresh fails. The receipt records the failure instead of making the client retry an already-posted approval. Actual approved production is preserved; projected dates/costs can remain stale until recovery succeeds. Watch lastForecastAt and the failed-projection queue.

Configure the private shared registry and SHARED_HOSTING=true. From the project root:

```
corepack pnpm exec tsx scripts/retry-projection.ts --tenant COMPANY_ID --list
corepack pnpm exec tsx scripts/retry-projection.ts --tenant COMPANY_ID --posting POSTING_ID --operator OPERATOR_NAME --reason REPAIR_REFERENCE
```

The list returns at most 100 failed rows. Repair the underlying data/configuration first. Retry resets only a failed projection and writes an activity audit in the same transaction; it does not reverse or repost labor/production. Successful rows cannot be reset through this command. No HTTP support impersonation endpoint was added.

Existing report-schedule controls show lastError and allow explicit re-enable after repair. Webhook delivery controls show terminal failures and permit manual retry only without an active claim. Manual redelivery still uses the original delivery ID: receivers must decide whether to return their prior result for that ID.

## Monitoring and limits

Observe structured projection_recovery_failed, sla_recovery_failed and request_failed events. Request diagnostics contain route/error codes, not SQL parameters or secret values. Check pending/failed webhook rows, expired report leases, paused schedules with errors, and daily_report_postings.recomputeFailedAt. Connect these signals to the deployment's monitoring system; no external alerting account was configured.

A lost remote webhook response is fundamentally ambiguous. Delivery remains at-least-once; a receiver must deduplicate X-SteelBuild-Delivery-Id. The app does not claim exactly-once external effects. General business API event creation outside a participating transaction retains its existing behavior; this repair does not redesign every route into a transactional outbox.

SLA failures retry on later sweeps and require source/configuration repair; they do not have the report/webhook five-attempt policy. A hung query can hold a transaction until the database or connection fails; there is no general query-cancellation or network-partition deadline guarantee. Bound database capacity and monitor lock waits. Retain receipt identities when pruning payloads; do not erase retry history to make a failed task appear successful.

## Migration and recovery

Apply 0015_webhook_delivery_leases, 0016_report_worker_recovery, then 0017_projection_recovery to every company schema before starting this build. Stop old workers during cutover: mixed old/new workers are unsupported because old code ignores the new boundaries. Back up databases and associated files first. Startup refuses missing worker tables/columns. New-company provisioning applies the complete migration chain.

Additive defaults preserve existing completed records. Legacy pending webhooks are unclaimed until the new worker acquires a lease. Earlier report occurrences already advanced by old code cannot be reconstructed automatically; reconcile suspected historical missed deliveries privately. Do not fabricate receipts or replay old notifications without review.

Rollback must preserve new claims, attempts and receipts. Prefer a forward fix. If restoring, restore a coordinated database/files backup into an isolated recovery environment, review potentially accepted webhook deliveries, then resume with compatible workers. Never remove tokens or reset counters while a worker may still be active.
