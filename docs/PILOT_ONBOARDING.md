# Outside pilot: onboarding and tracking (Phase 5)

How to bring an outside erection contractor on, what "onboarded" means, and how to show a buyer
that it stuck. Written for the operator. It describes the product as it runs today.

## Exit criteria for the pilot

1. At least two outside companies paying for 60 days or more.
2. Weekly active use on real jobs.
3. No data-loss or isolation incident.

Criterion 2 is measured by `node dist/control.js usage` (see `CONTROL_PLANE.md`). Criterion 1 is
read from Stripe. Criterion 3 is the incident log at the end of this file plus
`node dist/control.js orphans` and the backup records.

## State on 2026-11-30

| Item                                  | State                                                                                                                                                                                                                                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Front page with prices                | Live at `https://steelbuild-pro.com`.                                                                                                                                                                                                                                                             |
| Prices on the page vs. Stripe         | Match, checked 2026-11-30: Pro $79 / $790, Team $59 / $590 per seat, Enterprise $89 / $890 per seat (month / year).                                                                                                                                                                               |
| Signup                                | Open by invitation: the form asks for an access code, and the front page says "Ask for access".                                                                                                                                                                                                   |
| Confirmation email                    | Not sent. Email delivery is parked; the access code stands in for it.                                                                                                                                                                                                                             |
| Taking payment (Stripe live checkout) | Parked. A pilot company cannot pay by card yet.                                                                                                                                                                                                                                                   |
| Terms, Privacy Policy, DPA            | In `legal/`, served on the platform host. The owner reports attorney approval on 2026-11-30. The published text still carries a pilot notice and five passages marked "Open item" (liability cap, indemnity, venue and arbitration, retention period, DPA liability), and has no clause on taxes. |
| Outside security review               | Scope written (`SECURITY_REVIEW.md`). Not commissioned.                                                                                                                                                                                                                                           |

Two of these decide what a pilot can prove:

- **Without live checkout nobody is "paying".** The 60-day clock for criterion 1 starts on the day a
  company's first invoice is paid, not on the day it signs up.
- **A trial lasts 14 days (`TRIAL_DAYS`, 1 to 90), then the workspace goes read-only.** Until live
  checkout is on, keep a pilot company working past day 14 by setting its plan by hand:
  `node dist/control.js plan <company> team <seats>`. That marks it active without a card. Record it
  in the pilot log below as unpaid, so it is never counted as revenue.

## Bringing one company on

1. **Agree the pilot in writing** (an email is enough): which plan, how many people sign in, the
   price and when billing starts, who the administrator is, and that they can export their data and
   leave at any time.
2. **Send the access code and the link** `https://steelbuild-pro.com/signup`. Hand the code out
   one company at a time; change `SIGNUP_ACCESS_CODE` after a batch.
3. **They fill in the form:** company name, workspace address (`name.steelbuild-pro.com`), work
   email, and acceptance of the three documents. The workspace is built in a few seconds. Each
   acceptance is recorded with version, time and address (`SELF_SERVE_SIGNUP.md`).
4. **First sign-in** at their workspace with the same email makes that person the administrator.
5. **First session, with them on a call (about 45 minutes).** Follow the Getting started page in
   the app: company settings, people and job roles (with cost rates, or hours cannot be entered),
   one real job, its schedule, and the first daily report.
6. **Confirm it from the operator side:** `node dist/control.js usage <company>` shows people
   signed in, 1 or more active jobs, and a daily report in the current week.
7. **Before day 14:** either they subscribe (once live checkout is on) or set the plan by hand as
   above.

## What "onboarded" means

A company counts as onboarded when all of these are true, from its own records:

- 1 or more active jobs that are real work, not a demo.
- 2 or more people have signed in.
- A daily report turned in on that job within the last 7 days.

## Weekly check (10 minutes, every Monday)

1. `node dist/control.js usage`. Note "full weeks in a row" for each pilot company. A week with no
   active person or no daily report breaks the run: call them that week, not next month.
2. `node dist/control.js traffic 168`. Any errors (5xx) for a pilot company are a blocker to look at
   the same day.
3. `node dist/control.js backups`. Every company has a backup from the last 24 hours.
4. Add a line to the pilot log.

## What to fix during the pilot

Only blockers: something that stops a pilot company's weekly use, loses or exposes data, or gives a
wrong number on a pay application, cost report or timesheet. Everything else goes on a list for
after the pilot.

## Pilot log

One row per company per week. Keep it here so it travels with the code into the diligence pack.

| Week of | Company | Plan | Paying since | Seats | Active people | Daily reports | Weeks in a row | Support requests | Blockers open |
| ------- | ------- | ---- | ------------ | ----- | ------------- | ------------- | -------------- | ---------------- | ------------- |
|         |         |      |              |       |               |               |                |                  |               |

## Incident log

Anything that lost data, showed one company another's data, or kept a company from working for
more than an hour. "None" is a valid entry only if this table is kept up.

| Date       | What happened                                                                                                 | Companies affected             | Data lost | Fixed by                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------- | -------------------------------------------------------------------------------------------------- |
| 2026-11-30 | Site returned 502 for about 8 minutes (13:34 to 13:42 MST) during a release that changed the database schema. | All four hosted (none outside) | None      | Health check set on the host the same day; backups before a schema change now run three at a time. |
