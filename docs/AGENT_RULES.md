# Agent rules, thresholds and per-job mutes

How a company sets up what the project agents check. The list of rules and thresholds lives in one file, `shared/agentRules.ts`; the screen, the engine and the tests all read it.

## Rules screen (Agents → Rules, administrators only)

| Control        | What it does                                                                                                        | Saves                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Rule switch    | Turns one rule on or off for the whole company. An off rule raises nothing; its open cards clear on the next check. | At once                   |
| Thresholds     | The numbers a section's rules compare against, each with a default and a range.                                     | Save changes, per section |
| Reminders      | Reminders about proposals waiting on a decision, and the repeat for administrators (0 is off, 14 days at most).     | At once                   |
| Recent changes | The last 30 changes: what, from, to, who, when.                                                                     | Read-only                 |

Rules that follow from the code (`server/services/agents/settings.ts`, `index.ts`):

- With nothing set, every rule runs exactly as it did before this change. Defaults equal the old constants.
- A section's thresholds are checked together before any is stored. The pay application's due day cannot be before the day it is first asked for.
- Only values that differ from the defaults are stored (company setting `agent_thresholds`), so a default changed later reaches every company that kept it.
- A stored value that is no longer valid is ignored one by one; it never stops a run.
- The job replay under Tune and replay still uses the default thresholds. Replaying with a company's own numbers is not built yet.

## Mute on one job (job → Risks)

Anyone who can edit the job can mute an agent, or one of its rules, on that job, with an optional last day.

- A muted check raises nothing on that job and is left out of the job's health. Its open cards clear on the next check.
- Every mute is listed on the Risks tab, with a banner, so a quiet job is not mistaken for a clean one.
- A second mute of the same thing replaces the first.
- A rule switched off for the company cannot be muted on a job: it is already silent everywhere.
- The linked-risk agent still reads drawings, loads and crew when one of those agents is muted on a job. Mute "Linked risks" as well to silence the chain.

## Data

Migration `drizzle/0050_agent_rule_settings.sql` adds three tables and changes none.

| Table                 | Holds                                                       |
| --------------------- | ----------------------------------------------------------- |
| `agent_rule_settings` | One row per rule that was ever switched; no row means on    |
| `agent_job_mutes`     | One row per agent or rule muted on a job                    |
| `agent_rule_changes`  | Every switch, threshold, reminder and mute change, with who |

## Adding a rule or a threshold

1. Add the rule's key and label under its agent in `RULES`, or the threshold in `THRESHOLDS` (default, range, unit).
2. Raise the rule from the agent's check, reading numbers from `c.t`.
3. `shared/agentRules.test.ts` fails if a check raises a rule that is not listed, or lists one it never raises.

## Tests

- `shared/agentRules.test.ts`: the rule list against the checks, threshold ranges, saved values, mutes.
- `server/services/agents/cardControls.test.ts`: the engine's filter.
- `server/services/agents/agents5.mysql.test.ts`: switches, thresholds, mutes, who may change what, the change list (runs in CI with `POSTING_TEST_MYSQL`).
