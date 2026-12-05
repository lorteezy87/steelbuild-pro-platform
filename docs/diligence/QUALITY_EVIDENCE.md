# Quality evidence

Every push and pull request runs `.github/workflows/verify.yml`. A deploy does not happen unless it
passes.

| Check                                   | What it proves                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| Type check and lint, Ubuntu and Windows | The code compiles under strict TypeScript on both                                |
| Unit and component tests                | 2,600+ tests, including component tests for schedule, daily reports, financials  |
| MySQL tests on a real MySQL 8           | Posting, permissions, isolation, migrations and recovery against a real database |
| Multi-process recovery                  | A process killed mid-write leaves no duplicate or lost work                      |
| Two-process failover                    | Sessions, retries and permission changes hold across both processes              |
| Browser end to end                      | Daily report → approval → posting → pay application, in a real browser           |
| Coverage report and test counts         | Published on each run's summary page; artifact kept 90 days                      |

Figures from CI run [47495860767](https://github.com/lorteezy87/steelbuild-pro-platform/actions/runs/47495860767) on `main` (`87a9eb2`), 2026-12-05:

| Job                                     | Tests passed | Skipped | Test files |
| --------------------------------------- | ------------ | ------- | ---------- |
| MySQL 8 (`mysql-regressions`)           | 2,625        | 3       | 248        |
| Ubuntu (no database: MySQL suites skip) | 2,408        | 220     | 248        |
| Windows (no database)                   | 2,407        | 221     | 248        |

Update this table from the latest run before sending the pack: `gh run list --branch main --workflow verify.yml -L 1`, then `gh run view <id> --log | grep "Tests "`.

Also checked by operator command on live data: `orphans` (rows pointing at nothing),
`disk-check` (nothing left on server disk), `secrets` (every secret present, values never shown).
