# Webhook worker failure recovery

Webhook deliveries now use durable MySQL claim tokens and 120-second leases rather than connection-scoped advisory locks. Migration 0015 adds claimToken, leaseExpiresAt and claimedAt without rewriting existing delivery identifiers or payloads. Apply the normal migration chain before running updated workers. Stop old workers during upgrade: older binaries do not honor claim tokens.

An atomic conditional UPDATE claims a due row and increments attempts before any external transport. Only the matching token with an unexpired lease can acknowledge success or schedule a retry. All eligibility and lease comparisons use database time. Losing a database connection does not release the persisted claim. A crashed or stalled worker's lease expires; a later scheduler pass reclaims it. Each claim consumes the five-attempt budget even if the process crashes before transport. Exhausted expired claims become failed dead letters. Known transport failures back off 1, 4, 16 and 64 minutes; crash recovery waits for lease expiration and the next poll. Missing or inactive webhook configuration also consumes this bounded budget.

Manual retry resets only terminal success/failed rows whose lease is absent or expired. It cannot reset a pending/live claim or bypass an ordinary pending retry's backoff. The delivery ID and payload remain unchanged across retries. Enqueue launches are deferred until the surrounding database transaction commits, then offered to a process-wide queue with at most four active tasks and 100 waiting tasks. Foreground requests wait only for queue registration, never remote transport. Overflow is left pending in the durable outbox for the scheduled worker. Each queue task restores the captured server-selected tenant and explicitly exits transaction context; rollback never queues a delivery. Manual and scheduled retries retain their existing direct execution behavior.

External delivery is at-least-once, not exactly-once. A receiver may accept a POST before the sender crashes or loses the acknowledgement. Recovery can send the same delivery again. Receivers must persistently deduplicate X-SteelBuild-Delivery-Id. A worker stalled past lease expiry can overlap a recovery worker at the external receiver; fencing protects database state, not an external endpoint. The existing HTTPS transport bounds its request to ten seconds, but DNS/event-loop stalls can outlive that bound. No network request is executed in the recovery tests: postWebhook is mocked.

## Reproduction

Use only the disposable local MySQL server at mysql://root@127.0.0.1:33079. The integration suite creates a uniquely named webhook_lease_test database and removes only that database during teardown. Set POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 and run (the legacy WEBHOOK_MYSQL_TEST=1 flag is also accepted):

    npx vitest run server/webhooks/lease.mysql.test.ts server/webhooks/queue.test.ts server/webhooks/target.test.ts

The suite exercises 20 racing claimants, attempt persistence before mocked transport, live-claim manual-reset rejection, expired lease reclaim, stale acknowledgement fencing, actual client-connection destruction, crash after receiver acceptance before acknowledgement with stable delivery ID, five consecutive crashed claims and dead-letter recovery, explicit terminal reset, retry backoff, and expired-owner rejection even before another worker claims. Standard test runs skip the integration suite unless explicitly enabled. Target tests use mocked DNS/HTTPS.


Queue tests additionally prove the four-active/100-waiting bound, nonblocking post-commit scheduling, rollback exclusion, tenant preservation and closed-transaction detachment. The real-MySQL queue overflow test retains 16 excess deliveries as pending and subsequently completes them through the poller using mock transport only.

