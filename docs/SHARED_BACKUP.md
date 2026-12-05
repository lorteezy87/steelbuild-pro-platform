# Off-site backup for shared hosting

Step-by-step restore and the monthly timed drill, written for someone other than the developer:
[RESTORE_RUNBOOK.md](RESTORE_RUNBOOK.md).

A shared server backs up every company, and the company registry, to an S3-compatible bucket. It is on whenever the five backup settings are present; without them the server logs that company data is **not** being backed up.

## Settings

| Variable                                                                                           | Value                                                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | Bucket and a key that can read and write it                                                      |
| `BACKUP_ENCRYPTION_KEY`                                                                            | 32 random bytes, base64. **Keep a copy outside the host; without it no backup can be restored.** |
| `BACKUP_INTERVAL_DAYS`                                                                             | Optional. Default 1 (daily) on a shared server                                                   |
| `BACKUP_KEEP`                                                                                      | Optional. Archives kept per company. Default 14                                                  |

## What is stored

| Folder in the bucket          | Contents                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared/companies/<company>/` | That company's full database and every file in its private folder                                                                                                 |
| `shared/control/`             | The company registry (hostnames, plans, subscriptions, accepted agreements, sealed company settings) and, when the key is kept on disk, the key that unseals them |

Every archive is AES-256-GCM encrypted before upload and carries row counts and a checksum. Each folder is pruned on its own. A self-hosted site may share the bucket: its archives live under `steelbuild/` and are never listed or pruned by the shared server.

If `CONTROL_SECRET_KEY` is set as a variable rather than kept on disk, it is not in any archive. Keep a copy of it with the encryption key.

## Schedule and health

The server checks hourly, starting two minutes after it starts, and backs up anything whose newest archive is older than the interval. Companies are done one at a time. Results are logged as `[backup] <company>: uploaded ...` or `[backup] <company>: FAILED: ...`.

`/api/ready` on any hostname reports one word for the whole server: `ok`, `pending` (not checked yet), `stale` (some archive is more than a day overdue), `failed` (the last pass could not back something up) or `off`. Point an uptime monitor at it.

## Before a schema change

At start, before a company's schema is changed, that company is backed up off site. This happens
only when a migration is pending on a database that already holds data.

- A failed backup stops the start before the schema is touched; the previous version keeps serving.
- An archive less than 15 minutes old counts, so a retried start does not upload twice.
- `MIGRATE_WITHOUT_BACKUP=true` skips it for one start. Remove the variable afterwards.
- Without backup settings there is nothing to take; the start logs a warning and goes on.
- With no server disk, the backup first fetches the company's files from the bucket, so a start
  that changes the schema takes longer. If the host's health-check timeout is shorter than that,
  the deploy fails safely; raise the timeout and deploy again.

## Commands

Run inside the server's container.

```
node dist/control.js backups                 newest archive and count for each company and the registry
node dist/control.js backup                  back up everything now
node dist/control.js backup fmsteel          back up one company now
node dist/control.js restore-drill fmsteel --admin-email you@example.com
                                             timed restore into a separate suspended copy, checked, then removed
```

## Restore one company

To look at a backup without disturbing the company, restore it as a new company:

```
node dist/control.js import-backup fmsteel-check --from-company fmsteel --admin-email owner@example.com
```

To put a company back to its newest backup, discarding what is in it now:

```
node dist/control.js import-backup fmsteel --from-company fmsteel --admin-email owner@example.com --replace --discard-current-work
```

On a server that keeps files in object storage, the restore uploads the files there and reports
`"filesIn": "bucket"`; on a no-disk server (`DISKLESS=true`) it then removes its local copy. A restore
drill on 2026-11-30 found that files were being left on the server's disk only; this is the fix.

`--key shared/companies/fmsteel/backup-<stamp>.sbbk` picks an older archive. The company is suspended during the swap and its hostnames, plan and subscription are kept. Sign-ins are unchanged, because a company's own backup already holds them. Files in its folder are moved aside, not deleted.

## Losing the whole server

**Drill (safe on the live server, run monthly):**

```
node dist/control.js restore-control control_drill
```

It downloads the newest `shared/control/` archive, decrypts it, restores it into a scratch schema
`control_drill` on the same MySQL server, checks every table's row count, checks that the current
`CONTROL_SECRET_KEY` opens every company's settings, prints a report and drops `control_drill`. The
live registry is never touched. A non-zero exit or any name in `companiesNotOpened` is a failed drill.

**Recovery, after the control database is lost:**

1. On the new MySQL server, set `CONTROL_DATABASE_URL` to a temporary schema (for example
   `.../control_tmp`), with the same `BACKUP_*` settings and the same `CONTROL_SECRET_KEY`.
2. `node dist/control.js restore-control control --keep`
3. Change `CONTROL_DATABASE_URL` to `.../control` and redeploy. Drop `control_tmp`.
4. Restore each company with `import-backup <company> --from-company <company> --admin-email ... --replace --discard-current-work`.

**Not yet automatic:** if the MySQL server holding the company databases is also gone, each
company's stored database address still points at the old server. That address lives in the
sealed settings and has to be changed per company before step 4.

Keep `BACKUP_ENCRYPTION_KEY` and `CONTROL_SECRET_KEY` somewhere outside Railway (a password
manager). Without both, the backups cannot be opened.

## Before a schema change: timing and the health check

- Every company with a pending schema change is backed up before any schema is touched, three at a
  time (`PROTECT_AT_ONCE`). About 2.5 minutes per ~520 MB company, so 4 companies take about 5
  minutes instead of 10.
- The new version does not answer until that is done. **The host must keep the old version serving
  meanwhile.** On Railway that needs, in the service's Settings: Healthcheck Path `/api/ready`, and
  a Healthcheck Timeout long enough for the backups (1800 seconds). `railway.json` in this repo is
  not read by the service (no config file path is set there), so the setting has to be made in the
  dashboard.
- 2026-11-30: with no health check set, the deploy of migration 0031 took the site down for about
  8 minutes (13:34 to 13:42 MST) while four companies were backed up one after another. No data was
  lost.
