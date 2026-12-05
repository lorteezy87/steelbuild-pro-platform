# Backup and restore evidence

Design and commands: `../SHARED_BACKUP.md`.

## What runs

- Every company and the company registry are backed up to an S3-compatible bucket, daily by
  default, checked hourly. 14 archives are kept per company.
- Each archive holds the company's full database and files, is encrypted with AES-256-GCM before
  upload, and carries row counts and a checksum.
- `/api/ready` reports backup health for the whole server (`ok`, `pending`, `stale`, `failed`,
  `off`); the uptime check reads it every 10 minutes.
- Before a company's schema is changed, that company is backed up; a failed backup stops the
  change (`server/services/sharedPreMigrationBackup.ts`, added 2026-11-30).

## Backup health, 2026-12-05

`GET /api/ready` on the live company site returned `{"status":"ok","database":"ok","backup":"ok"}`.
`ok` means the last backup pass succeeded and no company's newest archive is more than one day past
its interval; it does not give archive times. The archives themselves were not listed (that needs
the operator shell: `node dist/control.js backups`).

## Restore drill, 2026-11-30

| Step                      | Result                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| Source                    | Newest off-site archive of the live company                                                |
| Target                    | A new, separate company (`fmsteel-drill`), created suspended                               |
| Database                  | Restored; row counts matched the archive's manifest for every table                        |
| Files                     | 1,229 files, 644.6 MB, all placed in object storage, none on server disk                   |
| Defect found by the drill | First run left files on the server's disk only. Fixed the same day and the drill repeated. |
| Orphan check afterwards   | 151 links checked, 0 orphans, on all four companies                                        |

## Backup with no server disk, 2026-11-30

After the server's disk was removed, a backup of the live company was run by hand
(`node dist/control.js backup fmsteel`): archive uploaded at 12:29 UTC with all 1,229 files, in
1 minute 51 seconds. That is also roughly what a start that changes the schema adds per company of
this size.

## Not yet proven

- A restore timed end to end against a stated recovery-time target. Targets are now written down
  (recovery point 26 h, one company back in 4 h; [RESTORE_RUNBOOK.md](../RESTORE_RUNBOOK.md), pending
  the owner's sign-off) and `node dist/control.js restore-drill <company>` measures both. Not yet run
  on the live server.
- A restore performed by someone other than the developer, from the written steps alone. The
  runbook is written for that person and ends with a drill record to paste below.
- Loss of the encryption key is unrecoverable by design; where the offline copy is kept is the
  owner's record, not in this repository.
