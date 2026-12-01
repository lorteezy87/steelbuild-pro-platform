# Control database

The control database is the one place that records which companies exist, where each one's data
lives, and what each one is paying for. It replaces the hand-edited registry file
(`tenants.json`) on servers that take signups or bill customers.

It holds no business data. Each company's jobs, schedules and reports stay in that company's own
schema, reachable only by that company's own database account.

## Turn it on

| Setting                   | Required    | Purpose                                                                                                                                                               |
| ------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CONTROL_DATABASE_URL`    | Yes         | `mysql://USER:PASSWORD@HOST:3306/sbpcontrol`. Setting this turns the control database on. The schema is created on first boot if the account is allowed to create it. |
| `CONTROL_SECRET_KEY`      | Recommended | At least 32 characters. Seals company secrets before they are stored. If it is not set, a key is generated once and kept at `/data/private/control.key`.              |
| `REGISTRY_RELOAD_SECONDS` | No          | How often the running server re-reads the registry. Default 30, minimum 5, `0` turns the refresh off.                                                                 |

On Railway, with the MySQL service named `MySQL`:

```
CONTROL_DATABASE_URL=mysql://root:${{MySQL.MYSQL_ROOT_PASSWORD}}@${{MySQL.RAILWAY_PRIVATE_DOMAIN}}:3306/sbpcontrol
```

Keep a copy of `CONTROL_SECRET_KEY` (or the generated key file) with your backups. Without it the
stored company settings cannot be opened, and every company would have to be re-provisioned.

## What happens on first boot

1. The schema and its six tables are created (`companies`, `company_hosts`, `billing_events`,
   `signups`, `terms_acceptances`, `control_meta`).
2. Every company still listed in the registry file is copied in as an **Internal** company:
   never billed, never limited. The file is left in place as a record and is no longer read.
3. Migrations are applied to every company's schema, as before.

The pilot company created by the hosted bootstrap moves across this way with no action needed.

## No restart to add a company

The running server re-reads the registry:

- immediately after this process changes it (a signup finishes, a Stripe event arrives);
- every `REGISTRY_RELOAD_SECONDS`, which is how other replicas and operator changes are picked up.

A new or changed company is admitted only after its database passes the same checks every company
passes at startup (its own schema, an account limited to that schema, tables migrated). If a
company's new settings fail, it keeps running on its previous settings and the failure is logged as
`company_not_admitted`. If the control database cannot be read, the registry already in force keeps
serving.

## What is stored, and how

- **In the clear:** company ID and name, hostnames, storage folder, plan, seat count, subscription
  status and dates, Stripe customer and subscription IDs, billing email.
- **Sealed (AES-256-GCM):** the company's database URL and password, its session secret, and the
  sign-in client secret. A copy of the control database alone does not expose any company.

## Operator commands

Run inside the container (Railway: `railway.cmd ssh`, then the command):

```
node dist/control.js list
node dist/control.js show acme
node dist/control.js plan acme enterprise 25     # set a plan by hand
node dist/control.js suspend acme                # block everything except billing
node dist/control.js activate acme
node dist/control.js sweep                       # close out unfinished signups now
```

Changes take effect on the next registry refresh. The tool prints plan and status only, never a
database URL or a secret.

## Servers that do not use it

Without `CONTROL_DATABASE_URL` nothing changes: the server reads `TENANTS_CONFIG_FILE`, there are
no plans or limits, and the registry file is now re-read on the same timer, so editing it no longer
needs a restart either.

## Limits to know

- A plan set with `node dist/control.js plan` is overwritten by the next Stripe event for that
  company, if the company has a Stripe subscription.
- Removing a company (`status = deleted`) stops serving it. Its schema and files are kept; delete
  them by hand once you are sure.
- The automatic pre-migration off-site backup still covers single-company mode only (Phase 3,
  task 3.6).

## Deleting a company

Permanent. Use it for restore-drill copies and for a company that has left and asked for removal.

```
node dist/control.js suspend <company>
node dist/control.js delete-company <company>                       # reports only: files, database, hostnames, blockers
node dist/control.js delete-company <company> --confirm <company>   # deletes
```

- Refused unless the company is suspended and has no live subscription.
- Order: marked deleted (no longer served) → files removed from the bucket → database and its account
  dropped → hostnames released. If files remain after removal, it stops before the database.
- Only a database carrying the company's standard name is dropped; anything else is reported and left.
- The company's row stays, marked deleted, with billing history and terms acceptances.
- Off-site backup archives are not touched; they age out under backup retention.
- Needs `PROVISIONING_DATABASE_URL` in the environment it runs in.

## Usage by company

```
node dist/control.js usage [company]
```

Read-only. For each company, from its own database: people switched on and how many have signed in
(ever, last 7 days, last 30), active jobs, the first and latest recorded action, and a table of the
last 8 weeks (Monday to Sunday, UTC dates) with people who did something, daily reports turned in
(drafts excluded), jobs with a report, and hours entered. "Full weeks in a row" counts back from
last week and stops at the first week with no active person or no daily report: it is the measure
for the pilot exit criterion "weekly active use on real jobs". Paying status and revenue come from
Stripe, not from this report.

## Billing check and unlink

```
node dist/control.js billing-check
node dist/control.js billing-unlink <company>
```

`billing-check` is read-only: the Stripe key's mode (from its prefix, never the key), each
configured price looked up in Stripe and compared with the price on the front page, and each
company's stored Stripe customer looked up with the current key. `billing-unlink` forgets a
company's Stripe customer and subscription in the control database and changes nothing in Stripe;
use it for records made in test mode. See `BILLING.md`, Going live.

## capacity

`node dist/control.js capacity [replicas]`: read-only. Worst-case database connections against MySQL's `max_connections`, with the number of companies that fit at the current pool size. Run before adding companies and weekly during the pilot. See SHARED_HOSTING.md, Connection capacity.

## Funnel: signup to paying

```
node dist/control.js funnel        signup attempts over the last 90 days
node dist/control.js funnel 30     signup attempts over the last 30 days
```

Read-only. One line per company (Internal companies are left out): the day it signed up, the
furthest step it has reached, the first step it has not done, days from signup to the first daily
report turned in, days since it last moved forward, and how many office and field people signed in
during the last 7 days. Above the table: signup attempts by outcome. Below it: how many companies
have done each step.

The steps, in order: administrator signed in, first real job created, second person signed in,
first daily report turned in, first daily report approved, first pay application, paying
subscription. Each is the date of the first record that proves it, read from the company's own
database, so the report needs no tracking script and sends nothing to an outside service. Two
limits: a "signed in" date is the date the person's account was created, and the example job
(Getting started, "Look around first") is never counted as a job.

`usage` says whether a company is still using the product; `funnel` says where a company stopped.
Call the company named in `nextStep` about that step.
