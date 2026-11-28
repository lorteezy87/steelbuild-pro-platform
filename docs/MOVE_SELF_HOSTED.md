# Moving a self-hosted site into shared hosting

A self-hosted single-company site (see [RAILWAY_SELF_HOSTED.md](RAILWAY_SELF_HOSTED.md)) can be moved into a shared server as one company. The move reads one of the site's own off-site backups. The source site is never contacted or changed, so it stays available as the fallback.

## What carries over

- Every table and row, checked against the backup's row counts, then upgraded to the current schema.
- Every uploaded file (drawings, documents, receipts, model files), under its original key.
- Not password logins. Shared hosting signs people in through the provider. One administrator is re-linked; everyone else who could sign in is listed in the report and must be invited again. People without sign-in access (field hands on time sheets) are unaffected.
- Not the old site's session secret, backup settings or API key settings. Those belong to the deployment, not the company.

## Before you start

1. On the shared server, set the source site's five backup settings so it can read the archive: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `BACKUP_ENCRYPTION_KEY`. The same settings turn on the shared server's own backups (see [SHARED_BACKUP.md](SHARED_BACKUP.md)), which use separate folders in the bucket.
2. The administrator must already have signed in to some company on the shared server with the same email address (for example the empty company created by signing up). That proves the identity; an email address alone is never accepted.

## Rehearse

Run inside the shared server's container:

```
node dist/control.js import-backup fmsteel-rehearsal --name "FM Steel (rehearsal)" --admin-email owner@example.com --admin-from fmsteel
```

This creates a new company on the `internal` plan (never billed) at `fmsteel-rehearsal.<TENANT_BASE_DOMAIN>`, restores the newest backup into it and prints a report: tables, rows, files copied, files skipped, who needs a new invitation, and counts of jobs, tasks, documents and drawings. The server starts serving it within 30 seconds. If anything fails, the new database, account and folder are removed.

Open the rehearsal company and check jobs, drawings, a model, a pay application and a daily report. Compare the counts with an administrative export from the source site.

Skipped files are keys shared hosting refuses to serve (a `%`, `:` or control character, or a name ending in a dot or space) and links. They are reported, never renamed. Resolve each one before the real move.

## Move

1. Stop data entry on the source site and have field devices sync.
2. Make sure a backup newer than the last change exists (the source site logs `[backup] uploaded`).
3. Restore over the empty company that will keep the address and the subscription:

```
node dist/control.js import-backup fmsteel --admin-email owner@example.com --replace
```

`--replace` is refused when the company already has a job. The company is suspended while its tables are swapped and reactivated at the end. Its hostnames, plan, subscription, seats and accepted agreements are kept. Files already in its folder are moved aside to `<folder>.before-import-<stamp>`, not deleted. If the run is interrupted the company stays suspended; run the same command again to finish.

4. Sign in, check the work, then invite the people listed under `needInvitation`.
5. Remove the rehearsal company's access (`node dist/control.js suspend fmsteel-rehearsal`).

## Options

| Option                                                      | Meaning                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `--latest` (default), `--key <object key>`, `--file <path>` | Which archive to restore                                                                               |
| `--admin-from <company>`                                    | Company where the administrator has already signed in. Defaults to the target company with `--replace` |
| `--name`, `--plan`                                          | Display name and plan for a new company. The plan defaults to `internal`                               |
| `--replace`                                                 | Restore over an existing company that has no jobs                                                      |
