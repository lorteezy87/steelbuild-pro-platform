# Synthetic multi-company load verification

`scripts/customer-load.mjs` runs the real built production server against a dedicated disposable MySQL 8 instance. It refuses any connection except the explicit `POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079` opt-in. Five newly created databases each receive a separate restricted account, signing secret, host and temporary private storage root. The harness drops only the names it created and removes its own temporary directory in `finally`. Interrupted execution can leave those disposable fixtures behind; never reuse this port for real customer data.

Build first, then run from the repository root in PowerShell:

```powershell
npm run build
$env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
node scripts/customer-load.mjs ../round7-review/logs/customer-load-long
```

Port 3116 must be free. No billing workflow, external provider or customer record is exercised. The process uses synthetic signed administrator sessions. This verifies tenant routing and authorization boundaries, not live OAuth, TLS or customer identity-provider onboarding.

## Workload and bounds

The default profile creates 100 projects per company. One event-heavy project per company contains 10 sequences, 100 daily reports, 100,000 production events with matching progress rows, and 100,000 model history events over 10,000 piece keys. Totals: 500 projects, one million history/production events and 500,000 linked progress rows. Production source snapshots identify their individual synthetic piece. This is a deliberately concentrated history workload; the remaining projects do not carry full business datasets.

Ten readers alternate recent history, deep keyset history, per-piece history, production context/counts, production history and project lists. Five writers concurrently issue each void twice, verifying exactly one report revision increment. Writes are spread across the entire default 1,800-second window. Every read asserts company-specific content; additional requests attempt cross-company token reuse and must receive UNAUTHORIZED. After server process restart, retries must preserve the committed revision. Direct SQL assertions verify void counts, remaining progress counts/tons/pieces and report revisions for all five companies.

Configuration bounds prevent an accidental unbounded benchmark:

| Environment           |                             Default | Allowed |
| --------------------- | ----------------------------------: | ------: |
| LOAD_DURATION_SECONDS |                                1800 | 10–1800 |
| LOAD_READERS          |                                  10 |    1–20 |
| LOAD_ITERATIONS       | 4500 per reader at default duration |  6–5000 |
| LOAD_WRITES           |                      30 per company |    1–60 |

For a shorter repeat, set `LOAD_DURATION_SECONDS=10`, `LOAD_ITERATIONS=12`, and `LOAD_WRITES=5`; full dataset seeding still runs. Default maximum simultaneous requests is 20 (10 reads plus 5 paired writes); maximum supported harness setting is 30. Each request has a 15-second timeout. The default offers 45,000 reads, 1,500 expected cross-company denials and 300 writes/retries over at least 1,800 seconds (26 requests/second). The timer remains active until the target duration even if all iterations finish early. Pacing controls offered load; measured throughput is completed requests divided by the test window, not maximum server throughput. A slow request can extend the window, but the request count is bounded.

The built server measured here includes the bounded pool change: five connections and 100 queued acquisitions per tenant, two retained idle connections, 60-second idle retirement. Five companies therefore permit up to 25 pooled connections **per application replica**. This is not the total connection budget: include dedicated background-job advisory-lock connections, startup database probes, the harness administration connection and any monitoring/operations clients. Multiply applicable application/worker allocations by every replica. Capacity must be planned against the total number of active tenants and MySQL connection limits. Queue rejection and cross-pool responsiveness are separately exercised by the pool integration test.

## Long-profile instrumentation

The round 7 harness records private IPC process-memory counters alongside sampled Windows working set, plus pre/post-load and post-idle forced-GC diagnostics outside measured traffic. See MEMORY_SOAK_REPAIR.md for bounds, interpretation and exact test-only startup flags. No production HTTP memory endpoint or inspector is added. LOAD_IDLE_SECONDS defaults to120 seconds (0–300); use the final review's actual measurements and gaps.

Current evidence is under work/round7-review/logs/customer-load-long. The prior ten-minute round 6 and historical sixty-second results below have different profiles/builds/conditions and are not a before/after comparison. No CPU utilization or database I/O saturation claim is made.

## Historical 60-second evidence and limits

Corrected final run on 2026-11-09 passed: 1,540 requests in the approximately 60-second paced window plus five successful post-restart replays; zero unexpected errors and all company/revision/progress assertions passed. Offered throughput was 25.67 completed requests/second. Worst operation p95 was 160.44 ms (100-project list); worst p99 was 272.03 ms (production context), with overall maximum 417.40 ms. No test-target performance violation was observed, so this workload did not justify a speculative runtime query change.

| Operation                        | Requests | p50 ms | p95 ms | p99 ms |
| -------------------------------- | -------: | -----: | -----: | -----: |
| Recent model history             |      200 |  66.00 | 117.99 | 154.43 |
| Deep model history               |      200 |  53.61 |  85.41 | 108.59 |
| Per-piece model history          |      200 |  55.62 |  94.83 | 103.44 |
| Production context               |      200 |  70.87 | 114.79 | 272.03 |
| Production history               |      200 |  61.54 | 113.08 | 131.95 |
| Project list                     |      200 |  99.58 | 160.44 | 192.16 |
| Void mutation                    |      150 |  86.59 | 137.56 | 167.92 |
| Concurrent retry                 |      150 |  88.18 | 143.62 | 169.89 |
| Expected cross-company rejection |       40 |   8.49 |  20.30 |  28.33 |
| Replay after process restart     |        5 |  40.39 |  72.09 |  72.09 |

Machine: Windows 10.0.26300, Node v24.20.0, Snapdragon X X1E80100 (12 logical CPUs), 16.76 GB physical memory; dedicated loopback MySQL 8.4.11. Free memory before/after the whole fixture run was 0.81/1.85 GB. Maximum of the two sampled server working-set observations was 379.74 MB. These measurements include shared-workstation effects and are not continuous resource peaks.

Evidence is written under `work/round5-review/logs/customer-load-final`: result JSON includes p50/p95/p99/max latency by operation, counts/errors, duration, throughput, machine conditions and SQL/authorization checks; samples JSON retains each measured request; server log retains startup and background-worker diagnostics. In that historical run, working set was sampled only at workload start/end and labeled accordingly, not a continuous peak. MySQL memory is not independently sampled.

This is a shared developer workstation, not a dedicated benchmark machine. Other validation and background activity may influence results; no CPU utilization or database I/O saturation claim is made. Startup, migrations and data seeding are excluded from request latency and throughput measurements. No open-loop overload or long-term memory-leak conclusion follows from the paced profile.

The initial `customer-load-baseline` evidence is a diagnostic run, **not** a before/after performance baseline: the production build already contained the bounded pools. That run lasted 8.46 seconds and omitted linked progress/sequence fixtures; the corrected final profile is authoritative.

Engineering targets are p95 below 1,000 ms, p99 below 2,000 ms and zero unexpected errors. These are chosen test gates, not advertised guarantees. This run cannot establish customer-representative capacity without actual request distributions, larger company counts, sustained soak, real network/storage conditions and production monitoring. It does not test large model upload/rendering, billing, live mail/webhook delivery, real receiver deduplication, failover or crash-mid-transaction worker fencing. Restart replay proves durable committed mutation behavior; it does not prove recovery from a worker losing its database advisory lock while an external side effect remains in flight. Those remain separate operational gates.
