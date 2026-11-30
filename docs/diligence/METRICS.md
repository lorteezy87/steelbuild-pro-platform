# Usage and revenue

Stated plainly: as of 2026-11-30 there is one company using the product on real work and no
revenue. This file says how each figure is produced so it can be re-run on any date.

## Revenue

| Figure                    | Value today                  | Source                                 |
| ------------------------- | ---------------------------- | -------------------------------------- |
| Paying companies          | 0                            | Stripe (live mode not yet switched on) |
| Monthly recurring revenue | $0                           | Stripe                                 |
| Plans built and tested    | Trial, Pro, Team, Enterprise | `shared/plans.ts`, `../BILLING.md`     |

Prices are a starting point, not a decision (`../BILLING.md`).

## Usage

| Figure                                            | How to produce it                                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Companies, plan, status                           | `node dist/control.js list`                                                                                 |
| Requests, errors, response times per company      | `node dist/control.js traffic 720` (last 30 days)                                                           |
| Stored files per company                          | `node dist/control.js files`                                                                                |
| Active users, jobs, daily reports posted per week | Not yet a single command. Query per company database; add a `usage` operator command before a sale process. |

Snapshot, 2026-11-30: 1,598 requests and 0 errors in the measured window after request
statistics went live; the live company holds 1,229 stored files (644.6 MB).

## What a buyer will want that does not exist yet

- Two or more outside companies paying for 60 days or more.
- Weekly active users and retention by company.
- Support volume and response times.
