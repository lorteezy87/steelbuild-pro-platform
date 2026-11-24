# Separate-process crash recovery regression

Run from the repository root with a disposable MySQL server already listening on **127.0.0.1:33079**:

```powershell
$env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
node --import tsx scripts/multi-process-recovery.ts
```

This is a separate explicit integration command, not part of the default unit suite. It rejects every other database URL, creates two random owned schemas, applies the current migrations, and drops only those schemas in `finally`. It does not use `DATABASE_URL`, start billing, start the HTTP application, or send HTTP requests. Allow several minutes for migrations and fresh child imports. Do not run alongside a resource-measurement soak.

Each worker is a separately forked Node process with its own heap, tenant context, database pools and module caches. IPC announces the precise crash barrier; the parent forcibly terminates that worker and waits for its exit. There are no correctness assertions based on elapsed sleeps. Individual IPC waits have 30-second deadlines. Cleanup terminates remaining child processes and closes pools even after assertions fail.

The regression checks:

- Report claim crash before publication, crash after snapshot/notification writes inside the recipient transaction, and crash after recipient commit but before occurrence completion. Replacement processes recover exactly two recipient receipts, snapshots and notifications.
- Live stale report owner refused publication and completion after a replacement takes its expired lease. An active lease refuses a competing worker.
- Real `recomputeProject` writes within production `withDatabaseTransaction`, with the posting locked, followed by process death before receipt acknowledgement. Uncommitted effects roll back; a fresh `drainDailyPostingRecomputes` process converges, and another drain does not duplicate the snapshot.
- Webhook durable claim crash and local receiver acceptance before sender acknowledgement. Retry retains the delivery ID. The durable fixture receiver counts repeated arrivals but applies one effect per ID, demonstrating receiver-side deduplication.
- Live stale webhook owner refused acknowledgement after replacement, plus independent results for two companies using identical numeric IDs and identical synthetic delivery IDs.

Lease expiry is injected by updating only the owned fixture rows using database time. This avoids five-minute report and two-minute webhook waits while exercising the real claim/fencing APIs. Report publication uses the exported production atomic-recipient API with synthetic snapshot/notification inserts; it does not exercise report query authorization/rendering. Projection injection uses the actual recomputation and transaction APIs around the same locked posting/ack boundary; the replacement uses the production drain. The webhook receiver is a local MySQL fixture rather than the outbound dispatcher or an HTTP server. Accordingly this proves persistence, rollback, ownership and at-least-once recovery across OS processes, not external transport behavior, real multi-host networking, or exactly-once delivery to arbitrary receivers.

Output contains sanitized JSON check names and pass counts only. Schema names, claim tokens, credentials and application data are not emitted.
