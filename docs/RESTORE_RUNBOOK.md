# Restore runbook

Written for someone who is **not** the developer. Follow it top to bottom. Every command is copied
exactly; nothing needs to be worked out. If a step's result does not match what is written here, stop
and record what you saw in the drill record at the end.

Background and design: [SHARED_BACKUP.md](SHARED_BACKUP.md).

## Recovery targets

| Target                                                          | Value        | Why this number                                                                                                                                             |
| --------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Recovery point**: most work a company can lose                | **26 hours** | Backups run daily (`BACKUP_INTERVAL_DAYS` 1), checked hourly; a backup of a large company takes about 2 minutes. 24 h + 1 h check + margin.                 |
| **Recovery time, one company**: from "start restore" to working | **4 hours**  | Includes getting access, the restore itself (measured: see drill log), checking it, and telling the customer. The restore command alone should be far less. |
| **Recovery time, whole server lost**                            | **8 hours**  | New MySQL, control database restore, then every company.                                                                                                    |

These are proposed by the developer and need the owner's sign-off. To lower the recovery point, set
`BACKUP_INTERVAL_DAYS` to a fraction (`0.25` = every 6 hours). With `BACKUP_KEEP` at 14 that keeps
3.5 days of history instead of 14; raise `BACKUP_KEEP` to keep the same history.

## What you need before you start

1. A Railway account that is a member of the SteelBuild Pro project.
2. The Railway CLI on your computer: `npm i -g @railway/cli`, then `railway login`.
3. Access to the password manager entry that holds `BACKUP_ENCRYPTION_KEY` and
   `CONTROL_SECRET_KEY` (owner: write its name here: \_\_\_\_\_\_\_\_\_\_). You only need it if
   the server was rebuilt; on the running server both are already set.
4. The company ID you are restoring. `node dist/control.js list` shows them.
5. An email address to own the restored copy (yours is fine for a drill).

Open a shell in the running app (`--session` reconnects if your connection drops; a restore can run
for many minutes):

```
railway link        (pick the SteelBuild Pro project and the app service, once)
railway ssh --session
```

Every `node dist/control.js` command below is typed in that shell.

## 1. Drill: prove a restore works (monthly, safe on the live server)

This never touches the live company. It restores the newest backup into a new copy named
`<company>-drill-<date>`, suspends the copy so nobody can sign in, checks it, then deletes it.

```
node dist/control.js backups
node dist/control.js restore-drill fmsteel --admin-email you@example.com
```

`backups` shows the newest archive per company; note its time. The drill prints progress, then a
report and one line:

- `PASSED: fmsteel restored in 14.2 min from a backup 6.1 h old.` Fill in the drill record. Done.
- `FAILED: ...` The report's `problems` list says what. Do not retry blindly; copy the whole report
  into the drill record and tell the developer.

What a pass proves: the newest archive decrypts, its checksum and every table's row count match,
every file came back into object storage, no row points at a missing row, and both targets were met.

Options: `--keep` leaves the suspended copy for a closer look (remove it later with
`node dist/control.js delete-company <copy> --confirm <copy>`); `--rto-minutes` and `--rpo-hours`
test against different targets.

## 2. Real restore: one company is damaged or lost

Use this when a company's data is wrong or gone, and the server is otherwise fine.

1. **Tell the customer** work is paused. Anything entered after the backup's time will be lost.
2. **Find the backup to restore.**
   ```
   node dist/control.js backups fmsteel
   ```
   The newest is used by default. To use an older one (for example, the damage is older than the
   newest backup), note its key (`shared/companies/fmsteel/backup-<stamp>.sbbk`).
3. **Check it first** without touching the company: run the drill above with `--keep`, and confirm
   it passed. The copy stays suspended; do not activate it.
4. **Restore over the company.** This replaces what is in it now:
   ```
   node dist/control.js import-backup fmsteel --from-company fmsteel --admin-email owner@fmsteel.example --replace --discard-current-work
   ```
   For an older archive, use `--key <key from step 2>` instead of `--from-company fmsteel`.
   The company is suspended during the swap. Its hostnames, plan and subscription are kept.
   Expected end of output: `Database restored; row counts match for all N tables.` then a JSON report
   with `"mode": "replaced"` and `"filesIn": "bucket"`.
5. **Check it.**
   ```
   node dist/control.js orphans fmsteel
   node dist/control.js show fmsteel
   ```
   Orphans must end `RESULT: no orphan rows.` `show` must print `"status": "active"`.
6. **Sign in** at the company's address and open one job, its daily reports and one drawing.
7. **Tell the customer** it is back, and the time of the backup it came from.
8. **Remove the drill copy** from step 3:
   `node dist/control.js delete-company <copy> --confirm <copy>`.

## 3. The whole server is lost

Follow "Losing the whole server" in [SHARED_BACKUP.md](SHARED_BACKUP.md). You need both keys from the
password manager. One gap remains: if the MySQL server holding the company databases is also gone,
each company's stored database address points at the old server and must be changed per company
before restoring it. That step is not automated; ask the developer.

## Drill record

Copy this block into [diligence/BACKUP_RESTORE_EVIDENCE.md](diligence/BACKUP_RESTORE_EVIDENCE.md)
after each drill.

```
Date / time (with time zone):
Run by (name, and "not the developer" if so):
Used only this runbook? (yes / no, what else was needed):
Company:
Newest backup time:              Recovery point measured (h):        Target: 26 h   Met?
Restore time measured (min):     Target: 240 min (one company)                     Met?
Tables / rows / files restored:
Result line (PASSED / FAILED):
Problems, and anything in this runbook that was unclear or wrong:
Time from "opened this page" to "drill finished" (min):
```

The last line matters: it is the real recovery time, including finding access and reading the steps.
Fix this page wherever the person running it got stuck.
