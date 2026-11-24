# Application replica failover

`scripts/replica-failover.mjs` exercises two separately spawned production Node processes on loopback ports 3117 and 3118. Both use one private tenant registry and the same private storage roots. The two companies have distinct migrated MySQL schemas and restricted database accounts. The harness uses synthetic signed sessions and deletes its disposable schemas, accounts and temporary private files afterward.

Run only against the dedicated disposable MySQL instance after building the application:

```powershell
$env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
node scripts/replica-failover.mjs ../round7-review/logs
```

The checks cover concurrent delivery of one stable offline daily-report operation ID through both replicas, a hard kill of one process, retry through the survivor, restart with a different PID, and replay through the restarted process. SQL assertions require exactly one report and one operation receipt. Private upload through the first process is downloaded through the second; the other company is denied. Both warmed replicas must reject the next protected request after a committed SQL role-privilege revocation, and reject an existing session after membership deactivation.

Shared hosting previously reused role definitions for up to 30 seconds in each process. Invalidating the cache on one replica could leave another replica granting a revoked privilege. Shared hosting now reads role definitions from the tenant database for each new security context; the existing per-request promise still deduplicates reads within that request. Legacy single-host mode keeps its cache. In-flight requests retain their already-loaded security snapshot. The focused regression is `server/security/guard.replica.test.ts`.

Results are emitted as `REPLICA_FAILOVER_RESULTS.json` with actual process IDs and as `replica-servers.log`. This is same-machine, separate-process evidence. It does not establish remote-host or load-balancer failover, network-partition behavior, shared-storage service availability, or a kill during an uncommitted transaction. Killing happens after the operation response commits; the test proves durable retries across process loss and restart. Billing and external transports are not exercised.

Validated 2026-11-10 03:59 UTC: all nine harness checks passed. Initial process IDs were 38884 and 8232; restarted node 0 was 48132. The server log records `FORBIDDEN` for both next-request privilege checks and `UNAUTHORIZED` for both deactivated-member checks. Four focused unit/tenant-cache tests also passed. Evidence is in `../round7-review/logs/` in the review workspace.
