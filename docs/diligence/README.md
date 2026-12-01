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
3. **Billing is in Stripe test mode.** Plans and the webhook are built and tested; no live charges.
4. **One developer.** Bus factor of one; the documentation set and test suite are the mitigation.
5. **Foreign keys cover 65 of 151 table links.** The rest are enforced in application code and
   checked by the `orphans` operator command (`../DATA_INTEGRITY.md`).
6. **Intellectual-property ownership** has to be confirmed by counsel before a sale. This pack does
   not address it.

Refresh before sending: `node scripts/license-report.mjs`, `pnpm audit --prod`,
`node dist/control.js backups`, `node dist/control.js traffic 720`, and the figures in
QUALITY_EVIDENCE.md from the latest CI run.
