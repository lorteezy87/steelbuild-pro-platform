# Crews and resource workload

A **crew** is a named group of people, such as "Raising gang 1", that is assigned to tasks as one unit. Crews are managed under **Resources → Crews**. A crew can be assigned from any task's assign picker (the **Crews** group) or from the task drawer's **Crew** field.

## Data

| Table                       | What it holds                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `crews`                     | Name (unique), optional `leadUserId` (always a member), who created it.                                     |
| `crew_members`              | One row per person per crew. A person may be on several crews.                                              |
| `task_assignments.crewId`   | A crew line on a task. It stands on its own line: no person, role, equipment or company on the same line.  |

Migration `drizzle/0048_crews.sql` only adds tables and a nullable column, so no existing data is changed.

- Deleting a crew takes it off every task it was on. The people stay on the tasks they hold by name.
- Removing the lead from a crew also clears the crew's lead.
- Crew membership grants **no** job access. Only a by-name assignment does, as before.

## How hours are counted (`shared/workload.ts`)

1. **Crew lines expand to their members.** Every current member carries the line's allocation %. Membership is read live, so changing a crew changes every task it is on.
2. **A person counts once per task.** If someone is on a task directly and through one or more crews, the highest of those allocations is used, never the sum.
3. **Effort-driven tasks** (effort hours > 0) split the remaining effort across everyone on the task in proportion to allocation. Unnamed crew-role lines take their share too. Companies and equipment carry no crew effort. The scheduler uses the same people count to work out how long an effort-driven task takes.
4. **Other tasks** take allocation % of the person's **own** daily hours. A 100% assignment on a 6-day, 10-hour job is a full day for someone on a 5 × 8 calendar, not 125%.
5. **Working days.** A person works a task only on days that are working days on both the job calendar and their own. Effort hours are spread over those shared days, so no effort is lost.
6. **Over-allocation is judged per day.** Two tasks back to back in one week are fine. Two 100% tasks on the same day are not. A week is flagged when any one day in it is over.
7. **Conflicts** are runs of over-allocated days. A weekend with no hours and no capacity doesn't break a run. Each conflict lists the dates, the worst day's hours against capacity, and every task with hours in the run, together with how the person is on it: **Direct** and/or the crew chip.

Timesheet-only users now appear on the workload when they are scheduled, directly or through a crew. Before this change they never appeared.

## Why the old warnings appeared

The old weekly calculation:

- put a task's whole crew-sized effort on the one or two people named on it;
- mixed the job calendar's days and hours with the person's capacity;
- let a company line shrink the named crew's share;
- counted a person twice when they were on a task twice (by name, and by name with a role);
- compared weekly totals only, without dates or the tasks behind them.

## Tests

`shared/workload.test.ts` covers these cases:

- one person in two crews on overlapping tasks;
- a person on a task directly and through a crew (fixed hours and effort-driven);
- a crew on back-to-back tasks;
- the calendar mismatch;
- crew-sized effort;
- company dilution;
- conflicts that run across a weekend.
