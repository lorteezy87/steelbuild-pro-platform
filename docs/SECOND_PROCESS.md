# Before running more than one app process

One process can keep things in its own memory and on its own disk. A second process behind the same
address shares neither. This is the list of what has to live somewhere both can reach, and how to
check it.

```
node dist/control.js secrets
```

prints where each item comes from (never a value) and whether it is ready for a second process.

| Item                            | One process                      | More than one                                                 |
| ------------------------------- | -------------------------------- | ------------------------------------------------------------- |
| Key that opens company settings | File on the disk volume          | `CONTROL_SECRET_KEY`                                          |
| Each company's session secret   | Control database, sealed         | Same; nothing to do                                           |
| Signup attempt limits           | Control database                 | Same; nothing to do                                           |
| Sign-in in progress             | A cookie in the person's browser | Same; nothing to do                                           |
| Uploaded files                  | Disk volume                      | Bucket (`FILES_S3_*`, see [FILE_STORAGE.md](FILE_STORAGE.md)) |
| Company registry                | Control database                 | Same; each process rereads it every 30 seconds                |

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
