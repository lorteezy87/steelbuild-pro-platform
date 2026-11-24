# Self-hosted single-company deployment (Railway)

One company per deployment. Uses the built-in password login (LOCAL_MODE) on a public HTTPS origin. This is not the multi-company SHARED_HOSTING mode, which requires an OAuth provider and refuses password login.

## How it is enabled

Self-hosted mode turns on only when `LOCAL_MODE=true` AND `PUBLIC_ORIGIN` is set. Without `PUBLIC_ORIGIN`, the desktop edition remains loopback-only and unchanged.

| Variable         | Value                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `LOCAL_MODE`     | `true` (set in Dockerfile)                                                                                              |
| `PUBLIC_ORIGIN`  | Exact public HTTPS origin, e.g. `https://web-production-01899.up.railway.app`. Must change if a custom domain is added. |
| `DATABASE_URL`   | `${{MySQL.MYSQL_URL}}`                                                                                                  |
| `LOCAL_DATA_DIR` | `/data` (persistent volume; uploads + session secret)                                                                   |
| `SETUP_TOKEN`    | Random 16+ char code required to create the first administrator. Unused once an account exists.                         |
| `PORT`           | `3000`                                                                                                                  |

## What self-hosted mode changes

- Listens on 0.0.0.0 and trusts one proxy hop for client IP/protocol.
- Accepts only the `PUBLIC_ORIGIN` Host header; rejects foreign `Origin` on requests. Loopback-only exception for the server's own signed `/manus-storage/` fetches (signature still verified).
- Session cookies: `Secure`, `HttpOnly`, `SameSite=Strict`.
- First-admin setup requires `SETUP_TOKEN` (constant-time compare).
- Login rate limit: 10/min per client IP plus a 60/min global ceiling.
- Adds HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`.

Code: `server/local.ts` (publicOrigin/isSelfHosted), `server/_core/cookies.ts`, `server/_core/index.ts`, `client/src/components/shell/LocalSignIn.tsx`. Tests: `server/selfHosted.test.ts`.

## Startup

`scripts/start-hosted.sh` hands the data volume to the unprivileged `node` user and drops root (`RUN_AS_ROOT=true` skips this), takes an off-site backup if this boot has migrations to apply (refusing to migrate if that backup fails; `MIGRATE_WITHOUT_BACKUP=true` overrides for one deploy), applies checked-in migrations (retrying while MySQL starts), then runs `dist/index.js`. Refuses to start without `DATABASE_URL`, or with LOCAL_MODE but no `PUBLIC_ORIGIN`.

## Off-site backup (Cloudflare R2)

`server/services/offsiteBackup.ts` runs inside the app. Hourly it checks the newest backup in the bucket; when it is older than `BACKUP_INTERVAL_DAYS` (default 7) it uploads a new one and keeps the newest `BACKUP_KEEP` (default 8). First check runs 2 minutes after start, so a fresh deploy with no backups uploads one right away. Results are logged as `[backup] uploaded ...` or `[backup] FAILED: ...` in Railway logs.

Each archive (`steelbuild/backup-<timestamp>.sbbk`) contains a consistent logical MySQL dump (single snapshot transaction), a manifest with row counts and a SHA-256, and the whole `LOCAL_DATA_DIR` (uploads + session secret). It is AES-256-GCM encrypted before upload; tampering or a wrong key fails decryption.

| Variable                                                  | Value                                                                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `BACKUP_S3_ENDPOINT`                                      | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`                                                                             |
| `BACKUP_S3_BUCKET`                                        | e.g. `steelbuild-backups`                                                                                                   |
| `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` | R2 API token, Object Read & Write, scoped to that bucket                                                                    |
| `BACKUP_ENCRYPTION_KEY`                                   | 32 random bytes, base64 (`openssl rand -base64 32`). **Keep a copy outside Railway; without it no backup can be restored.** |
| `BACKUP_INTERVAL_DAYS`, `BACKUP_KEEP`                     | Optional: defaults 7 and 8                                                                                                  |

Setting some but not all of the five required variables disables backup with a logged error rather than silently skipping.

### Restore

From any machine with Node 22, this source tree (`pnpm install`), the backup variables above, and network access to the target MySQL:

```
node scripts/restore-offsite-backup.mjs --list
node scripts/restore-offsite-backup.mjs --latest --verify-only
node scripts/restore-offsite-backup.mjs --latest --database-url mysql://user:pass@host:port/db --data-dir ./restored-data
```

The target database and data directory must be empty unless `--replace` is passed. After restore, row counts are checked against the manifest. Copy the data directory onto the app's volume (`/data`) and restart the app. A restore was rehearsed into a fresh MySQL database: all 73 tables, every row, the column/index catalog and every file matched the source byte-for-byte, and the restored app accepted the original password.

## Operations

- Keep one replica: login rate limiting, scheduled jobs and the session secret file are per-process/volume.
- Back up MySQL and the `/data` volume together; restore them as a pair.
- Offline field work (`/field-offline`) requires a valid HTTPS certificate for the service worker.
