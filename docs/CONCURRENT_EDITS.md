# Two people, one record: stale-write guards

When two people have the same record open, the later save must not wipe out the earlier one, and an
approver must never approve figures they did not see. This page lists which records are guarded, how,
and which are not yet.

## How a guard works

The server sends a token with the record: a revision number, a version number, or a fingerprint (a keyed
hash of what the screen shows). Every change sends the token back. The server locks the row, checks the
token against the record as it stands, and refuses the change with `CONFLICT` if anything moved in
between. The person sees a plain message and reloads; nothing is merged or guessed.

Fingerprints (`server/services/decisionStamp.ts`) are keyed with the company's session secret, so a
fingerprint reveals nothing about a value the viewer is not allowed to see (a change order's cost impact,
for example). They cover only what a person edits or decides on. Clocks and derived columns (SLA dates,
scores, formula fields) are left out, so a record does not "change" just because a day passed.

## Guarded

| Record                                           | Changes guarded                                      | Token                                         | Since                               |
| ------------------------------------------------ | ---------------------------------------------------- | --------------------------------------------- | ----------------------------------- |
| Daily report                                     | save, submit, approve, return, reopen, delete        | report revision                               | Dec 2026 (save offline-only before) |
| Timesheet entries (approval queue)               | approve, return                                      | fingerprint per entry                         | Dec 2026                            |
| Expenses (approval queue)                        | approve, return; check and change now under one lock | fingerprint per expense                       | Dec 2026                            |
| RFIs, submittals, change orders, other log items | edit, state change                                   | fingerprint (fields, state, custom values)    | Dec 2026                            |
| Pay application                                  | save, mark submitted, reopen                         | fingerprint (header, lines, scheduled values) | Dec 2026                            |
| Crew hours grid                                  | save week                                            | fingerprint of the week                       | before Dec 2026                     |
| Lift plans                                       | save, delete                                         | version                                       | before Dec 2026                     |
| Model workspace and production capture           | events, settings                                     | model version, report revision                | before Dec 2026                     |
| Drawing sheets (bulk issue, review)              | issue, status                                        | expected revision id                          | before Dec 2026                     |

## Not guarded yet (last write wins)

| Record                                        | Risk                                                                                          | Next step                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Schedule tasks (dates, quantities, durations) | Two schedulers editing the same task: the later save wins.                                    | Add a task version or fingerprint to `tasks.update`, `moveDates`, `move`. |
| Schedule of values lines                      | Two people editing one line's scheduled value. Pay applications now catch it at billing time. | Fingerprint on `sov.saveLine`.                                            |
| A person's own timesheet and expenses         | Same person in two tabs. Low risk: only the owner edits them.                                 | None planned.                                                             |
| Job settings, company settings                | Rare concurrent edits; settings are small.                                                    | None planned.                                                             |
| Expense invoicing, time invoicing             | Marks approved records invoiced; amounts are frozen by then.                                  | None needed.                                                              |

## Using it from a client

- Read the record, keep its `revision` / `stamp` / `version`, send it with every change.
- After a successful save, use the token the save returned (or reload) before the next change.
- On `CONFLICT`: show the message. Keep unsaved typing on screen when there is any; otherwise reload.

Tests: `server/services/decisionStamp.test.ts`, the stale-change cases in
`server/services/dailyPosting.mysql.test.ts`, `server/routers/crew.mysql.test.ts`,
`server/routers/sov.mysql.test.ts` and `server/services/workerRecovery.mysql.test.ts`.
