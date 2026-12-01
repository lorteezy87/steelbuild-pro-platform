# Self-serve signup

A new company goes from a web form to a working workspace with no operator: its own schema, its
own restricted database account, migrated tables, a trial plan, and a first administrator.

Measured on the test database: about 3 seconds from submitting the form to a workspace that
answers on its own hostname.

## How it works

1. **Form** at `https://PLATFORM_HOST/signup`: company name, workspace address, the person's work
   email, and acceptance of the Terms of Service, Privacy Policy and Data Processing Agreement.
2. **Proof of email.** A confirmation link is emailed; nothing is created until it is opened. If the
   server has no email configured, an access code you hand out takes its place.
3. **Build.** Schema and account are created, migrations run, the company is registered on a trial,
   and the running server starts serving `name.TENANT_BASE_DOMAIN` without a restart.
4. **First sign-in.** The person signs in at their workspace with the same email. The sign-in
   provider must report that address as verified; that person becomes the administrator. It works
   once.

## Settings

| Setting                                               | Required              | Purpose                                                                                                                                                                                                                                                            |
| ----------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SIGNUP_ENABLED`                                      | Yes                   | `true` opens signup. Anything else keeps it closed.                                                                                                                                                                                                                |
| `PLATFORM_HOST`                                       | Yes                   | Hostname for signup and the Stripe webhook, for example `start.steelbuild-pro.com`. It can never be a company's hostname.                                                                                                                                          |
| `TENANT_BASE_DOMAIN`                                  | Yes                   | Companies get `name.` + this, for example `steelbuild-pro.com`.                                                                                                                                                                                                    |
| `PROVISIONING_DATABASE_URL`                           | Yes                   | A MySQL account allowed to create schemas and accounts. Used only while a signup is being built.                                                                                                                                                                   |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Yes                   | The sign-in provider every new company uses (see `SIGN_IN_PROVIDER.md`).                                                                                                                                                                                           |
| `TERMS_VERSION`                                       | Yes                   | The version people accept, for example `2026-09-21`. Change it whenever a document changes.                                                                                                                                                                        |
| `TERMS_URL`, `PRIVACY_URL`, `DPA_URL`                 | No                    | `https://` links to the three documents. Default: the copies in the repository's `legal/` folder, served at `https://PLATFORM_HOST/legal/terms`, `/legal/privacy` and `/legal/dpa`. To change a document, edit its `.md` file, change `TERMS_VERSION`, and deploy. |
| `SMTP_URL`, `MAIL_FROM`                               | One of these two rows | Email, used to confirm the address (see `EMAIL.md`).                                                                                                                                                                                                               |
| `SIGNUP_ACCESS_CODE`                                  | One of these two rows | At least 12 characters. Required on the form when set. Use it for an invitation-only pilot.                                                                                                                                                                        |
| `TRIAL_DAYS`                                          | No                    | Default 14 (1 to 90).                                                                                                                                                                                                                                              |
| `SIGNUP_MAX_COMPANIES`                                | No                    | Default 100. Signup pauses at this many companies.                                                                                                                                                                                                                 |
| `PLATFORM_TRUST_PROXY`                                | No                    | `true` behind Railway or another proxy, so the visitor's address is recorded instead of the proxy's.                                                                                                                                                               |

Signup also needs `SHARED_HOSTING=true` and the control database (`CONTROL_PLANE.md`). If anything
required is missing, signup stays closed and the startup log says which setting:
`[platform] signup is closed (missing TERMS_URL)`.

## Subdomains and certificates (one-time setup)

Each company gets `name.steelbuild-pro.com`. Set this up once; no DNS change is needed per company.

1. **Railway:** service → Settings → Networking → Custom Domain → add `*.steelbuild-pro.com`.
   Railway shows two CNAME records (the wildcard and `_acme-challenge`) and a TXT record. It
   issues and renews the wildcard certificate itself.
2. **Railway:** add the platform host as a second custom domain, for example
   `start.steelbuild-pro.com`. Railway's Hobby plan allows two custom domains per service, which is
   exactly these two; the Pro plan allows 20.
3. **DNS provider:** create the records Railway shows. If the DNS is on Cloudflare, follow the
   "Wildcard Domains on Cloudflare" note in Railway's domain documentation before proxying.
4. **Sign-in provider:** allow the callback for every company with one wildcard entry:
   `https://*.steelbuild-pro.com/api/oidc/callback`. WorkOS accepts a wildcard in the left-most
   label, one level deep, in staging and in production; a wildcard cannot be the default redirect.
5. Confirm with `https://start.steelbuild-pro.com/signup`.

Workspace addresses are one label: 3 to 29 letters and digits, starting with a letter, hyphens
allowed between. Names such as `www`, `admin`, `api`, `billing` and `support` are reserved.

## Terms acceptance record

Each signup writes three rows to `terms_acceptances` in the control database, one per document:
company, email, document, version, time (UTC), network address and browser. They are written when
the form is submitted, before anything is built. Administrators see them under Administration →
Billing & plan. To export them:

```sql
SELECT companyId, email, document, version, acceptedAt, ip FROM terms_acceptances ORDER BY id;
```

When a document changes, change `TERMS_VERSION`. Existing companies keep the version they accepted;
asking existing companies to re-accept a new version is not built yet.

## Abuse limits

- Email confirmation or an access code before anything is created.
- 10 attempts per address per hour and 120 per hour overall (per server process).
- `SIGNUP_MAX_COMPANIES`.
- One company is built at a time; a burst queues.
- A form posted from another website is refused.

## When a signup fails

The person sees "The workspace was not created" with no technical detail; the cause is in the
server log as `signup_failed`.

- Everything that signup created (schema, account, registration) is removed and the name is free
  again.
- A signup **never** adopts or removes a schema or account it did not create. If the name already
  exists in MySQL, the signup fails and the existing schema is left untouched.
- If the server stops mid-build, the next housekeeping pass (every registry refresh) closes the
  signup after 15 minutes and removes its schema when the record proves this signup created it.
- The rare case that cannot be decided automatically (the server stopped during the
  create-schema step itself) is marked `cleanup_needed`. List them with:

```sql
SELECT id, companyId, step, updatedAt FROM signups WHERE step = 'cleanup_needed';
```

Check whether schema `sbp<name>` exists and is empty, then drop it and its account by hand.

- Unconfirmed signups expire after 24 hours and create nothing.

## Opening signup to anyone (go-live checklist)

Signup is invitation-only while `SIGNUP_ACCESS_CODE` is set. Removing it opens signup: the form
drops the code field, a confirmation link is emailed instead, and the front page buttons change from
"Ask for access" to "Start the trial" with no code change. Do these in order.

1. Two outside companies are onboarded and each reached "First daily report turned in" in
   `node dist/control.js funnel` without a call. If either needed one, fix what they got stuck on
   first.
2. Email works: send yourself an invitation from the Getting started page and open it. Signup refuses
   to start with neither email nor a code, and the log says so.
3. `SIGNUP_MAX_COMPANIES` is a number you can support (default 100). Start at 10.
4. `PLATFORM_TRUST_PROXY=true` is set, or every visitor shares one attempt limit.
5. Backups are current (`node dist/control.js backups`) and `node dist/control.js capacity` is not
   "over".
6. In Railway, delete the `SIGNUP_ACCESS_CODE` variable on the web service and let it redeploy.
7. Check: `https://steelbuild-pro.com/signup` shows no access code field; create a throwaway
   company with a real address, open the emailed link, sign in, then remove it with
   `node dist/control.js delete-company <company>`.
8. To close signup again, set `SIGNUP_ACCESS_CODE` back (12 or more characters). Nothing else
   changes.

## Not built yet

- Re-acceptance when `TERMS_VERSION` changes.
- Companies bringing their own domain or their own sign-in provider through the form. An operator
  can still set either by hand.

## One address for everyone

People do not need to know their company's address. The service's own hostnames (`PLATFORM_HOST` plus any in `PLATFORM_ALIASES`, for example the bare domain and `www`) show a front page with **Sign in** and, when signup is open, **Start a workspace**.

**Sign in** sends the person to the sign-in provider. When they come back, the proven identity is looked up in every active company:

- one company: the browser goes straight to that company's workspace and is signed in there;
- several: a short list to choose from;
- none: a page explaining how to get an invitation or start a workspace.

Someone who has just created a company and not signed in to it yet is matched on the provider-verified email address the signup recorded. Nothing about which companies or addresses exist is shown before the provider has vouched for the person. The front door keeps no session and cannot reach company data; each company still decides for itself when the browser arrives.

Setup:

1. Set `PLATFORM_ALIASES` to the extra hostnames, comma separated.
2. Point those hostnames at the server (DNS, and a custom domain at the host).
3. Add `https://<hostname>/api/oidc/callback` for each one to the sign-in provider's allowed redirect addresses.

Company addresses (`<company>.<TENANT_BASE_DOMAIN>`) keep working and are what the browser shows after sign-in. The lookup asks each company's database in turn; that is fine for hundreds of companies and is the first thing to index when there are thousands.

## The public front page

`/` on the platform address is the marketing page (`server/platform/landing.ts`). It is plain HTML and
CSS with no script, served with its own Content-Security-Policy that allows fonts and images from this
origin only. Fonts and the icon are in `client/public/site/` and are served at `/site/`.

- **Prices** on the page come from `LIST_PRICES` in `landing.ts`. Stripe does the charging, so when a
  price changes in Stripe, change it there too. Seats, minimums and what each plan includes are read
  from `shared/plans.ts`.
- **The main button** is "Start a trial" only when signup is open with no access code. With an access
  code set it becomes "Ask for access" (an email link) and the page offers the signup form to people who
  already have a code. With signup closed there is no link to signup at all.
- **`CONTACT_EMAIL`** sets the address the page shows. It defaults to `nick@steelbuild-pro.com`.
- The job in the drawing, the look-ahead and the pay application is an invented example.
