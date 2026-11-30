# Quality evidence

Every push and pull request runs `.github/workflows/verify.yml`. A deploy does not happen unless it
passes.

| Check                                   | What it proves                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| Type check and lint, Ubuntu and Windows | The code compiles under strict TypeScript on both                                |
| Unit and component tests                | 2,300+ tests, including component tests for schedule, daily reports, financials  |
| MySQL tests on a real MySQL 8           | Posting, permissions, isolation, migrations and recovery against a real database |
| Multi-process recovery                  | A process killed mid-write leaves no duplicate or lost work                      |
| Two-process failover                    | Sessions, retries and permission changes hold across both processes              |
| Browser end to end                      | Daily report → approval → posting → pay application, in a real browser           |
| Coverage report and test counts         | Published on each run's summary page; artifact kept 90 days                      |

Figures on 2026-11-30: 2,331 tests passed, 3 skipped, 209 test files. Update this line from the latest run before sending the pack.

Also checked by operator command on live data: `orphans` (rows pointing at nothing),
`disk-check` (nothing left on server disk), `secrets` (every secret present, values never shown).
