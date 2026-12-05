# Outside security review: scope, rules and triage

Status: scope written and an internal pre-review triaged (below). The outside review itself is
not yet commissioned; that is the owner's step. Hand this file to the reviewer as the brief.

## 1. What is being reviewed

SteelBuild Pro, shared hosting: one deployment, one MySQL database per company, company chosen
by hostname (`<company>.steelbuild-pro.com`). Node 22, Express, tRPC, React, MySQL 8, Cloudflare
R2 for files, WorkOS for sign-in, Stripe for billing (live mode since 2026-11-30), Railway for hosting (two
processes, no disk).

**Test target:** `fmsteel-rehearsal.steelbuild-pro.com` (a restored copy of real data) and a
second company created for the review. **Not in scope for active testing:** the live company
(`fmsteel`), the older self-hosted site, Railway/Cloudflare/WorkOS/Stripe themselves, denial of
service, social engineering, physical access.

**Given to the reviewer:** read access to the repository; two companies; in each, one account
per role (administrator, project manager, foreman, read-only, external/passive); one API token.

## 2. What we most need answered, in order

| #   | Question                                                                                                    | Where to look                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | Can a signed-in user of company A read or change anything in company B?                                     | `server/tenancy.ts`, `server/hosting/`, storage proxy, session cookies, API tokens |
| 2   | Can a user act beyond their privileges or outside their jobs?                                               | `server/security/guard.ts`, every `server/routers/*.ts` procedure                  |
| 3   | Can money records be forged, double-posted or changed after lock?                                           | daily report approve/reopen, time entries, `sov.ts`, expenses, invoicing flags     |
| 4   | Can stored files be read without rights, or an upload run as script?                                        | `server/drawingFiles.ts`, `modelImportFiles.ts`, `_core/storageProxy.ts`           |
| 5   | Sign-in, sessions, sign-up: fixation, replay, takeover, open redirect, invitation and access-code abuse     | `_core/oidc.ts`, `_core/sdk.ts`, `_core/cookies.ts`, signup and onboarding         |
| 6   | Billing webhook and plan limits: forged or replayed events, bypass of suspended/read-only state             | `server/hosting/` billing, `security/access.ts`                                    |
| 7   | Injection: SQL (raw queries, search, report builder), stored/reflected script, CSV/formula, path traversal  | report builder, search, imports (schedule XML, IFC, PDF, CSV), exports             |
| 8   | Assistant: prompt injection through job data or drawings leading to data from other jobs or other companies | `server/services/assistant/`                                                       |
| 9   | Offline field work: encrypted drafts on the device, sync replay, stale-revision overwrite                   | `docs/OFFLINE_FIELD_WORK.md`, `docs/OFFLINE_SYNC_SERVER.md`                        |
| 10  | Operator tools and backups: control database, restore, encryption keys, what the logs contain               | `server/cli/control.ts`, `server/control/`, `docs/SHARED_BACKUP.md`                |

## 3. Rules of engagement

1. Test only the two review companies. Stop and report at once if data from any other company
   appears.
2. No load testing, no automated scanning above 10 requests per second.
3. Do not exfiltrate real data; prove access with one record's ID, not its contents.
4. Secrets found (keys, tokens, passwords) are reported by location, never copied into the report.
5. Critical findings are reported the same day by phone or message, not held for the report.

## 4. What we want back

A written report: each finding with severity, the exact request or steps, affected code path,
and a suggested fix; a list of what was tested and found sound; a retest of fixed findings.

## 5. Severity and how fast we act

| Severity    | Meaning                                                                        | Fix target                      |
| ----------- | ------------------------------------------------------------------------------ | ------------------------------- |
| 🔴 Critical | Cross-company access, sign-in bypass, remote code execution, forged money      | Same day; live paused if needed |
| 🟠 High     | Privilege escalation inside a company, file read without rights, stored script | 3 days                          |
| 🟡 Medium   | Needs unusual conditions or leaks limited data; missing hardening              | 2 weeks                         |
| ⚪ Low      | Informational, defense in depth                                                | Backlog, reviewed monthly       |

Each finding gets a row in section 6 with owner, status and the commit that closed it.

## 6. Internal pre-review, 2026-11-30 (triaged)

Done before paying for outside time, so the reviewer does not spend it on these.

| #   | Finding                                                                                                                                                                                                                                    | Severity  | Status                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Shared hosting sent no Content-Security-Policy. The policy existed but was switched on for self-hosted only.                                                                                                                               | 🟡 Medium | **Mitigated:** now sent as Report-Only on shared hosting. **Open:** set `CSP_ENFORCE=true` after 3 clean days of `csp_violation` logs.                                                                                                                                    |
| P2  | No `Strict-Transport-Security`, `Referrer-Policy` or `X-Frame-Options` on pages (live response headers checked).                                                                                                                           | 🟡 Medium | **Fixed:** `server/_core/securityHeaders.ts`, on every response, every hostname.                                                                                                                                                                                          |
| P3  | Core tables had no foreign keys; a bug could leave money rows pointing at nothing.                                                                                                                                                         | 🟡 Medium | **Fixed** for 103 of 169 fixed links on `main`, counted 2026-12-05 (jobs, tasks, daily reports, postings, money, everything else under a job). The rest remain app-enforced; see `docs/DATA_INTEGRITY.md`.                                                                |
| P4  | Permission check loaded every job on each request (slow, and a wide read on every call).                                                                                                                                                   | ⚪ Low    | **Fixed:** scoped to the job in the request.                                                                                                                                                                                                                              |
| P5  | Dependencies: `pnpm audit --prod`.                                                                                                                                                                                                         | n/a       | **Clean** on 2026-11-30: no known vulnerabilities. Re-run before the review starts.                                                                                                                                                                                       |
| P6  | Attempt limits. Checked in code: sign-up and access-code entry are limited to 10 an hour per address and 120 an hour overall, counted across processes; each API token is limited per hour. Wrong API tokens were not limited per address. | ⚪ Low    | **Fixed:** an address is blocked for the rest of the hour after 30 wrong tokens (`server/api/badTokenLimit.ts`). Sign-in throttling is the identity provider's. **Check:** `PLATFORM_TRUST_PROXY=true` must be set on Railway, or every caller shares one address bucket. |
| P7  | One 50 MB JSON body limit for signed-in sessions (uploads travel as JSON).                                                                                                                                                                 | ⚪ Low    | **Accepted** for now; revisit with direct-to-bucket uploads.                                                                                                                                                                                                              |
| P8  | The restore-drill company (`fmsteel-drill`) holds a full copy of real data and had no delete command; it is suspended.                                                                                                                     | ⚪ Low    | **Tool built:** `node dist/control.js delete-company <company> [--confirm <company>]`. **Done:** `fmsteel-drill` deleted 2026-11-30.                                                                                                                                      |

## 7. Before the reviewer starts

1. Reactivate `fmsteel-rehearsal` for the review window (it is canceled) and create the second review company and the role accounts; record them outside the repository.
2. Re-run `pnpm audit --prod` and the orphan check (`node dist/control.js orphans`).
3. Confirm backups are current (`node dist/control.js backups`).
4. Decide the date P1 moves to enforced, so the reviewer tests the enforced policy.

## 8. Commissioning: shortlist and request for quote

Budget guide (public pricing, 2026): a focused web-app and API test of this size runs about
$5k to $15k; a full multi-tenant review with code access and retest, $15k to $30k. Fixed-price
small-company packages exist at the low end.

Shortlist (get three quotes; pick on tenant-isolation experience and retest included, not price):

1. Blaze Information Security: published fixed-price web app package. Only the top tier covers
   five user roles; retest is an add-on.
2. Stingrai: hybrid automated plus manual testing, published starting price.
3. SecureLayer7: fixed-price startup program. As of Dec 2026 it runs on their AI pentest engine,
   not a named human tester; ask for their manual service instead.
4. Software Secured: SaaS-focused, code-assisted testing.
5. A local or referred firm with a named tester and CREST or OSCP credentials.

Ask each for: named tester and credentials, sample report, retest included and its window,
code-assisted (grey box) approach, insurance, earliest start, total fixed price.

Request-for-quote email (paste-ready):

> Subject: Quote request: web application security test, multi-tenant SaaS (grey box)
>
> Hello,
>
> We're requesting a fixed-price quote for a security test of SteelBuild Pro, a project
> management web app for steel erection contractors.
>
> - Stack: Node 22, Express, tRPC, React, MySQL 8; hosted on Railway; files on Cloudflare R2;
>   sign-in through WorkOS; billing through Stripe.
> - Model: one deployment, one database per company, company chosen by subdomain.
> - Size: about 100 tables, about 50 API routers, five user roles, an API token interface.
> - Access given: repository read access, two test companies, one account per role in each,
>   one API token.
>
> Priority questions: cross-company data access; privilege escalation between roles and jobs;
> forging or changing locked payroll and billing records; file access and upload handling;
> sign-in and session handling; Stripe webhook handling; injection (SQL, script, CSV, path);
> prompt injection through the built-in assistant.
>
> Out of scope: denial of service, social engineering, the providers themselves, and our live
> company. Testing stays at or below 10 requests per second.
>
> Please include: total fixed price, days of testing, named tester and credentials, a sample
> report, whether a retest of fixed findings is included and within what window, and your
> earliest start date. Critical findings must be reported the same day.
>
> We can send the full scope brief and rules of engagement on request.
>
> Thank you,
> Nick Lortz
> SteelBuild Pro
