# Memory and multi-process recovery

Billing stays disabled. This round extends the prior ten-minute synthetic test and checks independent worker/app processes against shared MySQL and private storage. No production database, deployment or external webhook receiver is used.

## Implementation order

1. Inspect retained-memory observations and worker ownership boundaries; reproduce focused failures.
2. Repair coordination loss handling, replica-local stale authorization/calendar state, and bounded calendar retention/fallback.
3. Test independent-process crash/retry and two-app failover with durable IDs and two companies.
4. Run a longer instrumented synthetic soak on the final runtime, then validate fresh source archives on Windows and Linux.

## Coordination repair

Previously the sweep's dedicated advisory-lock connection had no ownership monitor. A worker could continue scheduling subsequent steps after that connection disappeared, and a cleanup failure could replace the original error. The connection now has a ten-second connection timeout, bounded acquisition/query/release waits, error/end handling and a five-second ownership probe. Probes do not overlap. Observed loss aborts a cooperative signal; job sweeps check it between steps and before advancing the daily forecast marker. Cleanup destroys only the dedicated socket and preserves the callback result/error.

This is coordination, not a new correctness lock. Domain transactions and report/webhook/projection receipts still prevent duplicate effective postings and stale acknowledgements. A running query or external effect is not forcibly canceled by the signal. Event-loop stalls or arbitrary network partitions can delay observation; the code does not promise a universal transaction deadline or exactly-once external delivery. Webhook receivers must deduplicate stable delivery IDs.

## Calendar retention and replica consistency

Shared-host calendar reads use current database state instead of a process-local cache that another replica cannot invalidate. Single-company mode retains at most 200 calendar objects, expires entries after 60 seconds and evicts least-recently-used entries. Missing/default calendar fallback is bounded: a deleted default or a concurrent deletion cannot cause endless recursive reads. Regression coverage verifies bounded fallback, eviction/expiry and immediate shared-mode changes. This code finding is not asserted to be the cause of the prior working-set rise.

## Cutover and operations

No new schema migration is required beyond 0000–0017. Keep all replicas on the same reviewed release, schema, company hosts/signing settings and durable private-file volume. Per-company database/storage boundaries remain unchanged. Do not give each replica an independent local upload directory and expect file failover to work. Budget pooled and dedicated connections across every replica. Restart/cutover is a separately authorized deployment action.

Read MEMORY_SOAK_REPAIR.md, MULTI_PROCESS_RECOVERY.md and REPLICA_FAILOVER.md for exact commands and scopes. The repair review records what was actually executed, including failures and verification gaps. Independent processes on one workstation do not verify remote-host outages, a production load balancer, storage replication, database promotion or regional failure. Those deployment-specific drills remain release gates.
