# Diligence pack

One folder for a buyer's first-round technical questions. Each file states what is true today
and where the proof is. Nothing here is a projection.

| Question                                       | File                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| What is it and how is it built?                | [ARCHITECTURE.md](ARCHITECTURE.md)                                         |
| How is customer data kept apart and protected? | [SECURITY_SUMMARY.md](SECURITY_SUMMARY.md)                                 |
| What third-party code ships, under what terms? | [DEPENDENCIES.md](DEPENDENCIES.md) (generated)                             |
| Can it be restored, and has that been proven?  | [BACKUP_RESTORE_EVIDENCE.md](BACKUP_RESTORE_EVIDENCE.md)                   |
| Who uses it and what does it earn?             | [METRICS.md](METRICS.md)                                                   |
| How is quality checked on every change?        | [QUALITY_EVIDENCE.md](QUALITY_EVIDENCE.md)                                 |
| How are outside pilots run and tracked?        | [../PILOT_ONBOARDING.md](../PILOT_ONBOARDING.md) (pilot log, incident log) |

## Known gaps, stated up front

1. **No outside paying customers yet.** One company (the builder's employer) uses it on real jobs.
2. **No outside security review yet.** Scope and internal findings are in `../SECURITY_REVIEW.md`.
3. **Billing is live but unproven.** Stripe switched to live mode 2026-11-30 23:30 MST
   (`../BILLING.md`). No live checkout had happened at the switch, so no live payment or webhook
   delivery has been seen yet.
4. **One developer.** Bus factor of one; the documentation set and test suite are the mitigation.
5. **Foreign keys cover 72 of 169 fixed table links** on `main`, 2026-12-05 (103 once the open
   pull request for job records merges). The rest are enforced in application code and checked by
   the `orphans` operator command (`../DATA_INTEGRITY.md`).
6. **Content security policy is report-only on the live company site** (checked 2026-12-05).
7. **Intellectual-property ownership** has to be confirmed by counsel before a sale. This pack does
   not address it.

## Claims and when they were last checked

| Claim                                 | Value                                   | Last checked | How                                                              |
| ------------------------------------- | --------------------------------------- | ------------ | ---------------------------------------------------------------- |
| Paying customers, revenue             | 0, $0                                   | 2026-11-30   | Stripe dashboard (not re-checked; needs owner login)             |
| Companies using it on real work       | 1                                       | 2026-11-30   | `node dist/control.js list` (needs operator shell)               |
| Billing mode                          | Stripe live mode; no live checkout seen | 2026-11-30   | `../BILLING.md` Going live; `node dist/control.js billing-check` |
| Tests passing on real MySQL 8         | 2,625 passed, 3 skipped                 | 2026-12-05   | CI run 47495860767 on `main`                                     |
| Known dependency vulnerabilities      | 2 (moderate, low), transitive           | 2026-12-05   | `pnpm audit --prod`                                              |
| Production packages, direct           | 447, 53                                 | 2026-12-05   | `node scripts/license-report.mjs`                                |
| Foreign keys                          | 72 of 169 fixed links                   | 2026-12-05   | schema vs `server/integrity/relations.ts`                        |
| Backups current                       | yes (`backup: ok`)                      | 2026-12-05   | `GET /api/ready` on the live site                                |
| Last full restore drill               | passed, row counts and 1,229 files      | 2026-11-30   | `BACKUP_RESTORE_EVIDENCE.md`                                     |
| Content security policy, live company | report-only                             | 2026-12-05   | `curl -sI https://fmsteel.steelbuild-pro.com/`                   |
| Outside security review               | none                                    | 2026-12-05   | `../SECURITY_REVIEW.md`                                          |

A row older than 30 days is stale: re-check it or say so in the pack.

Refresh before sending: `node scripts/license-report.mjs`, `pnpm audit --prod`,
`node dist/control.js backups`, `node dist/control.js traffic 720`, and the figures in
QUALITY_EVIDENCE.md from the latest CI run.
