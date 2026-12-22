# Before running more than one app process

One process can keep things in its own memory and on its own disk. A second process behind the same
address shares neither. This is the list of what has to live somewhere both can reach, and how to
check it.

```
node dist/control.js secrets
```

prints where each item comes from (never a value) and whether it is ready for a second process.

| Item                            | One process                         | More than one                                                 |
| ------------------------------- | ----------------------------------- | ------------------------------------------------------------- |
| Key that opens company settings | File on the disk volume             | `CONTROL_SECRET_KEY`                                          |
| Each company's session secret   | Control database, sealed            | Same; nothing to do                                           |
| Signup attempt limits           | Control database                    | Same; nothing to do                                           |
| Sign-in in progress             | A cookie in the person's browser    | Same; nothing to do                                           |
| Uploaded files                  | Disk volume                         | Bucket (`FILES_S3_*`, see [FILE_STORAGE.md](FILE_STORAGE.md)) |
| Company registry                | Control database                    | Same; each process rereads it every 30 seconds                |
| Schema changes at start-up      | Applied by the one process          | One process at a time (`boot` lock in the control database)   |
| Scheduled backups               | Built on the disk volume            | One process uploads (`backup` lock); built in a temp folder   |
| Disk copies of uploaded files   | Read when the bucket has no copy    | Not used (`DISKLESS=true`)                                    |
| Assistant answers in progress   | Company database (`assistant_jobs`) | Same; nothing to do                                           |

## Moving the key into configuration

The key on disk and `CONTROL_SECRET_KEY` are the same kind of value: put the file's contents in the
variable and every company opens exactly as before. Nothing is re-encrypted.

1. In the service console, show the key **to yourself only**: `cat /data/private/control.key`
2. Add the variable `CONTROL_SECRET_KEY` with that value (one line, no spaces around it) and deploy.
3. Check: `node dist/control.js secrets` shows `CONTROL_SECRET_KEY`, and the start-up log shows
   `{"event":"control_key","source":"configuration"}`. Sign in to a company to confirm it opens.
4. Then add `REQUIRE_CONFIGURED_SECRETS=true`. From here a process that is missing the variable
   refuses to start instead of quietly making a new key that opens nothing.

Keep a copy of the key somewhere safe outside the server. Without it, the sealed company settings in
the control database (database passwords, session secrets) cannot be read, and neither can a
restored copy of that database.

If a deploy with the variable set cannot open companies, the value was copied wrong: remove the
variable and deploy, and the server goes back to the file.

## Signup attempt limits

Signup allows 10 attempts an hour from one address and 120 an hour overall. The counts are kept in
the control database (`rate_windows`), in clock-aligned hours, so they hold no matter which process
receives a request. Only a hash of the address is stored. If the control database cannot be reached
for a moment, each process falls back to counting in its own memory rather than closing signup.

Sign-in itself is not rate limited here: the sign-in provider does that.

## Running without a disk volume (`DISKLESS=true`)

Some hosts, Railway included, do not allow more than one copy of a service that has a volume
attached. Two processes therefore means no volume at all: the only disk is the container's own,
which each process has to itself and which is emptied on every deploy.

`DISKLESS=true` tells the server that is the situation:

- Uploaded files are read from the bucket only. There is no fallback to a disk copy, because the
  other process would not have it.
- Each backup archive is built in a temporary folder (every file is fetched from the bucket each
  time) and the folder is removed afterwards. Size the container's temporary disk for the largest
  company's files.
- The key that opens company settings must be in `CONTROL_SECRET_KEY`. A missing key stops the
  start-up instead of creating a new key that opens nothing.
- The start-up refuses to continue if the control database, the key or `FILES_S3_*` is missing.

Two more things hold whenever there is a control database, with or without `DISKLESS`:

- **Start-up.** All processes start together on a deploy. The first takes the `boot` lock and
  applies schema changes; the others wait (up to 15 minutes) and then find everything current.
- **Backups.** Each hour one process takes the `backup` lock and uploads what is due. The others
  only look at how old each newest archive is, so `/api/ready` gives the same answer from every
  process.

### Status on the pilot

Done on 2026-11-30: the volume is removed and the web service runs two processes.

Before the volume went, a restore drill restored the newest `fmsteel` backup into a separate copy
(`fmsteel-drill`): 18,037 rows and 1,229 files. The first run showed the restore writing files to the
server's disk only; that was fixed (the restore now uploads to the bucket and removes its local copy
on a no-disk server) and the drill was run again clean before the volume was deleted. The lesson: run
a restore, not only a backup, before trusting a storage change.

### Before removing the volume

Removing a volume cannot be undone once the host's grace period has passed. In this order:

1. `node dist/control.js files-to-bucket` until it reports nothing copied, no conflicts, nothing
   skipped.
2. `node dist/control.js disk-check`. It is read-only. It compares every company's disk files with
   the bucket and lists everything else in the data folder by name. Go on only when it prints
   `RESULT: every uploaded file is in the bucket and the key is in configuration`, and you have
   read the list of other files and none of them matters.
3. `node dist/control.js backup` and check `backups` shows a fresh archive for every company and
   for `control`.
4. Set `DISKLESS=true` **with the volume still attached** and deploy. Use the app for a day:
   open drawings, upload a file, let the nightly backup run, run `node dist/control.js secrets`
   (every row should say ready). Nothing reads the volume now, so this is the rehearsal.
5. Only then remove the volume and raise the number of processes.

To go back at step 4, remove `DISKLESS` and deploy. After step 5 there is no going back to the disk;
the bucket and the off-site backups are the record.
