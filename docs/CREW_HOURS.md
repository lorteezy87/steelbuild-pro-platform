# Crew hours and manpower

One area, three tabs, under **Time & Cost → Crew & manpower** (`/crew`).

## 1. Enter hours

A manager enters the week's hours for the crew, by job.

- Add a job to the week, add workers from the People register, type regular and overtime hours
  for each day. Quarter hours, up to 24 in a day.
- **Copy last week's crew** brings the same people onto the same jobs with blank hours; **Copy
  crew and hours** brings last week's numbers too, to be checked before saving.
- **Export week (CSV)** is the sheet to send out for verification before payroll.
- Weekly roster (`/crew/roster`): everyone in the People register, the hours each had on each day
  across all jobs and all sources, regular, overtime and week total, and which jobs. Read-only;
  filter by name or job role, hide people with no hours, export CSV. **Payroll workbook (Excel)**
  gives three sheets (summary, by job, detail) with a column for every time code used that week:
  standby, T&M extra work, travel, yard time and premium codes such as double time are never folded
  into Regular. A premium code's column shows its multiplier, for example "Overtime (1.5x)". Hours on jobs the viewer does
  not manage count in the totals as "other jobs" without the job named. Built from `crew.week` by
  `shared/crewRoster.ts`.
- There is no Save button. The hours screen and the look-ahead save by themselves about a second
  after the last keystroke, and at once when the tab is hidden or the screen is left. A line under
  the toolbar always says which it is: "Everything on this screen is saved", "Saving…", or "Not
  saved" with the reason. Boxes outlined in red hold the save back until they are fixed.
- Putting a worker on a job is stored for the week even before any hours are typed (`crew_roster`),
  so the row is still there on the next visit. Taking the row off removes it, and its hours.
- Counted job roles on the look-ahead save with each tick.
- Saved hours are ordinary time entries (`source = crew`), approved by the person who entered
  them, so they count toward job cost the same way approved daily-report hours do.
- Hours that came from a daily report, a personal timesheet or the API show in the same cells in
  blue, read-only. They count toward the 24-hour limit, so the week is not entered twice.

Refused, with a plain message:

| Case                                                             | Why                                   |
| ---------------------------------------------------------------- | ------------------------------------- |
| A worker with no cost rate (person or job role)                  | Hours would post at $0                |
| More than 24 hours for a worker in a day, across all jobs        | Not a real day                        |
| A day in the locked payroll period, or hours already invoiced    | They are closed                       |
| New hours on a job that is not active, or for an inactive person | Existing hours can still be corrected |
| A save from a week someone else changed since it was opened      | Their work would be overwritten       |

**Who:** anyone who may approve time on a job (its project manager, or a role granting "Approve
time entries"). Cost is shown only to people with financial rights on the job.

## 2. Hours history

Every hour added, changed or removed, on this screen or on a personal timesheet: who, when, which
worker, job, day and type, and the hours before and after. Rows are only ever added
(`time_entry_history`). Names are copied in, so the record reads the same after a person or job is
renamed or removed. Filter by work date or name; export what is shown as CSV.

Hours posted by approving a daily report are recorded in the daily report's own posting record,
not here.

## 3. Three-week manpower look-ahead

- **Available** is counted straight from the People register: every active person whose job role
  is one of the roles ticked as field manpower. Hire, deactivate or change a role in Admin, People
  and the count follows. An administrator chooses the counted roles on this screen.
- **People out:** mark a person out for a day or a run of days; they come off Available those days.
- **Required:** each job's manager types how many people the job needs each day. The `»` button
  carries a week's first working-day number across the rest of that week.
- **Remaining** is Available less everything required, company-wide. Red is a shortage. The cards
  at the top give days short, the worst day and the peak need.
- Jobs another manager plans, which you cannot open, are counted in one "Other jobs" row so the
  total is the company's.
- Under a day that has hours recorded, "N with hours" shows how many people actually worked the job.
- Earlier weeks stay as they were planned; step back with the arrows.

**Who:** project managers and anyone who may view resource workload can see it. A job's need is
edited by whoever may edit that job. Past days are read-only.

## Checked by

`shared/crewHours.test.ts`, `shared/manpower.test.ts`, `server/routers/crew.mysql.test.ts`,
`server/routers/manpower.mysql.test.ts`, and `scripts/e2e-crew.mjs` (real browser, in CI).
