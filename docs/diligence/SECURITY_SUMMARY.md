# Security summary

As of 2026-11-30. Full review brief and open findings: `../SECURITY_REVIEW.md`.

| Area                  | What is in place                                                                                                                      | Proof                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Company isolation     | One database and one restricted account per company; company fixed by hostname before application code                                | `../SHARED_HOSTING.md`; `server/tenancy.mysql.test.ts`             |
| Sign-in               | WorkOS over OpenID Connect; signed, HTTP-only, same-site session cookies; membership checked on every request                         | `../SIGN_IN_PROVIDER.md`; replica failover checks                  |
| Permissions           | Role privileges checked per procedure, scoped to the job in the request; financial data behind its own privilege                      | `server/security/guard.ts` and its tests                           |
| Money records         | Posting happens once, at approval, in one transaction; submitted pay applications are locked                                          | `scripts/e2e-money-path.mjs` in CI; posting MySQL tests            |
| Transport and browser | HTTPS only (HSTS); no framing by other sites; strict referrer; content security policy (report-only on shared hosting until enforced) | Live response headers; `server/_core/securityHeaders.ts`, `csp.ts` |
| Cross-site requests   | State-changing requests must come from the company's own origin                                                                       | `server/tenancy.ts`                                                |
| Files                 | Private bucket; every download goes through the app's permission checks; stored files are served sandboxed                            | `../FILE_STORAGE.md`                                               |
| Secrets               | Held as host variables; company connection settings sealed in the registry; operator tool never prints them                           | `node dist/control.js secrets`                                     |
| Abuse limits          | Sign-up 10 an hour per address and 120 overall; API tokens per hour; wrong API tokens 30 an hour per address                          | `server/platform/routes.ts`, `server/api/badTokenLimit.ts`         |
| Backups               | Daily, per company, AES-256-GCM before upload, 14 kept; restore drilled                                                               | [BACKUP_RESTORE_EVIDENCE.md](BACKUP_RESTORE_EVIDENCE.md)           |
| Dependencies          | `pnpm audit --prod` clean on 2026-11-30; licenses reviewed by script                                                                  | [DEPENDENCIES.md](DEPENDENCIES.md)                                 |
| Data removal          | A company's files, database and hostnames can be removed by one guarded operator command                                              | `../CONTROL_PLANE.md`                                              |

## Not done

- No outside penetration test or code review yet.
- No SOC 2 or similar attestation.
- Content security policy is not yet enforced on shared hosting.
- No formal incident-response or data-processing documents beyond the terms shown at sign-up.
