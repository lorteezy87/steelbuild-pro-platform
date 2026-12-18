# Agent card controls

What a person can do with a finding the project agents raise, beyond approve and dismiss. The same card and controls show on **Agents**, on a job's **Risks** tab and on **Approvals → Agent proposals**.

## Controls

| Control             | What it does                                                                                             | Who                            |
| ------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Snooze              | Hides the card until a day (tomorrow, in 3 days, next Monday). At most 30 days.                          | Anyone who can decide the card |
| Wake now            | Ends a snooze.                                                                                           | Anyone who can decide the card |
| Hand off            | Gives the card to a named person who can decide it. They are notified ("Assignments" in their settings). | Anyone who can decide the card |
| Dismiss with reason | One tap: already handled, does not apply to this job, flagged too early or too often, not mine, other.   | Anyone who can decide the card |
| Undo dismiss        | Puts a dismissed proposal back, for 10 minutes. An approved proposal is not undone.                      | Anyone who can decide the card |

Rules that follow from the code (`server/services/agents/actions.ts`, `index.ts`):

- A snooze past the card's need-by day asks for confirmation first.
- A snoozed card comes back early when the finding's severity rises on a later run.
- A snoozed card still counts against the job's health. It is not logged as ignored while it is snoozed.
- Handing a card off ends its snooze. A card handed to someone else moves from "Needs you" to "Watching" for everyone else, and they can still decide it.
- When a finding clears and later returns, it comes back with no snooze, hand-off, reason or reminder history.

## Reminders (`server/services/agents/remind.ts`)

Run with the agents, every 15 minutes at most. Proposals only, never watched risks or snoozed cards.

| When                          | Goes to                                                        | Sent |
| ----------------------------- | -------------------------------------------------------------- | ---- |
| The day before need-by        | The person it was handed to, else its owner, else the job's PM | Once |
| Need-by has passed            | The same person and the job's PM                               | Once |
| Every N days after it is past | Administrators                                                 | Off  |

- A proposal raised in the last 12 hours is not reminded: its owner was just told it exists.
- One person gets at most 5 reminders from a run, then one line counting the rest.
- Reminders use the "Approvals needed" notification setting.
- Company settings: `agents_remind_open` (default on) and `agents_remind_admin_days` (default 0, off). There is no screen for these yet.

## Tuning

Dismiss reasons are stored on the decision log (`agent_events.reason`). **Agents → Tune and replay** uses them: when one reason accounts for half or more of a rule's dismissals (5 at least), the hint names it.

## Data

Migration `drizzle/0049_agent_card_controls.sql` adds nullable columns only, so no existing row changes.

| Column                                       | Holds                                   |
| -------------------------------------------- | --------------------------------------- |
| `agent_items.snoozedUntil`                   | The day a snoozed card comes back       |
| `agent_items.assignedUserId`, `assignedBy`   | Who it was handed to, and by whom       |
| `agent_items.decisionReason`, `decisionNote` | Why it was dismissed                    |
| `agent_items.remindStage`, `remindedAt`      | Reminders already sent                  |
| `agent_events.reason`                        | The dismiss reason, for rule statistics |

New decision-log events: `snoozed`, `assigned`, `reopened`, `reminded`.

## Tests

- `shared/agents.test.ts`: snooze days, queue sorting.
- `server/services/agents/cardControls.test.ts`: reminder stages, reason hints.
- `server/services/agents/agents4.mysql.test.ts`: every control and the reminders against MySQL (runs in CI with `POSTING_TEST_MYSQL`).
