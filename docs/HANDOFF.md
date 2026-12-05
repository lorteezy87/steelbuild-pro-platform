# SteelBuild Pro: Turnover Package

**As of:** 2026-11-10 06:15 MST (13:15Z)
**Owner:** Nick Lortz, PM at FM Steel (erection only, Phoenix AZ)
**Live commit:** `8574c2e` on branch `main` of this tree; `docs/HANDOFF.md` and `scripts/ops/` were added in the commit after it.
**Live since 2026-11-14:** the §12 + §13 tree (see §13 deploy record). Sections 1–10 describe the 11/10 state; §11–§13 are the changes since.
**Live URL:** https://web-production-01899.up.railway.app

Nick prefers direct, clipped answers: numbered, severity-coded, construction-PM framing, no fluff.

---

## 1. System at a glance

| Item          | Value                                                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack         | React, tRPC, Express, Drizzle, MySQL 8; pnpm 10.34.9; Vite/esbuild; vitest                                                                                              |
| Host          | Railway project **steelbuild-pro** (`4123de6e-7a38-40c7-bcca-628d02380401`), env **production**                                                                         |
| Services      | **web**: Dockerfile, service `ba92b901-f537-43cf-ba87-b4d489a372b3`, volume **web-volume** at `/data`, 5 GB. **MySQL**: volume **mysql-volume**, 5 GB                   |
| Mode          | Single-company self-hosted: `LOCAL_MODE=true` + `PUBLIC_ORIGIN` (password login). Multi-company (`SHARED_HOSTING`) is deferred because Nick has no second company yet   |
| Deploy source | CLI only (`railway up --service web --detach` from repo root). No GitHub repo is connected                                                                              |
| Start         | `scripts/start-hosted.sh`: runs `drizzle-kit migrate` (retries ×24), then `dist/index.js`                                                                               |
| Schema        | Migrations `0000`–`0017`, all applied                                                                                                                                   |
| Tests         | 1,877 total, all passing at `8574c2e`. Unit: `npx vitest run`. DB suites also need `POSTING_TEST_MYSQL` and `WEBHOOK_MYSQL_TEST` pointed at a throwaway MySQL with root |
| Replicas      | Keep **1**. Login rate limit, jobs, and the session-secret file are per process/volume                                                                                  |

Reference docs in this repo:

- `docs/RAILWAY_SELF_HOSTED.md`: hosting, backup, restore.
- `docs/archive/ROUND7_REPAIR.md`, `docs/archive/MODEL_HISTORY_REPAIR.md`: last repair rounds.

## 2. Secrets and access

**Rule:** never paste secret values in chat or files. Nick enters R2 keys in Railway himself.

**Where secrets live:**

- All of them are in Railway → web → Variables.
- **`BACKUP_ENCRYPTION_KEY`:** Nick holds a copy outside Railway. Without it, no backup can be restored.

**Loading them into a shell without printing:** `. scripts/ops/railway-env.sh` (needs `railway login` and `railway link`).

**Access limits:**

- No public MySQL URL; the DB is reachable only from inside Railway.
- SSH (port 22) is blocked from the agent container.
- To inspect live data, restore the latest backup into a local MySQL (see §4).

**Login:**

- Admin is user id 1 (Nick).
- `SETUP_TOKEN` only gates first-admin creation, which is already done.
- Never reset Nick's password on live. On a local restored copy you may set a throwaway password; keep it local.

## 3. Off-site backup (Cloudflare R2)

**What runs:**

- `server/services/offsiteBackup.ts`, started from `server/jobs/index.ts` when local mode is on and shared hosting is off.
- Checks hourly; the first check is 2 minutes after boot.
- Uploads when the newest backup is older than `BACKUP_INTERVAL_DAYS` (default 7).
- Keeps `BACKUP_KEEP` backups (default 8).

**Archive format:**

- Stored as `steelbuild/backup-<ts>.sbbk` = `"SBBK1"` + 12-byte IV + AES-256-GCM(tar.gz) + 16-byte tag.
- The tar holds `database.sql`, `manifest.json` (row counts and SHA-256) and `data/` (the `/data` volume).

**Latest backup:** `2026-11-10T08:12Z`. Verified: decrypts and its checksum matches.

- It is taken **before** tonight's carry-forward and Stair 2 work.
- Next scheduled backup is ~2026-11-17. Nick was offered a forced backup now and has not answered.

**Forcing a backup:**

1. Set `BACKUP_INTERVAL_DAYS=0.001` (setting a variable triggers a deploy).
2. Wait for the `[backup] uploaded` log line.
3. `railway variable delete BACKUP_INTERVAL_DAYS --service web`.
4. **`railway redeploy --service web -y`.** Deleting a variable does not redeploy; if you skip this, it keeps backing up every hour.

**S3 client:** must use `requestChecksumCalculation/responseChecksumValidation: "WHEN_REQUIRED"`.

**Restore and verify:** `node scripts/restore-offsite-backup.mjs --list | --latest --verify-only | --latest --database-url … --data-dir …` (add `--replace` to overwrite a non-empty target).

## 4. Inspecting live data safely (procedure used all session)

1. `. scripts/ops/railway-env.sh`
2. Create an empty local DB and grant it to the app's local user.
3. `node scripts/restore-offsite-backup.mjs --latest --database-url mysql://…/sb_copy --data-dir ./copy-data`
4. Analyze or dry-run against the copy. `server/services/carryForward.ts` has a `dryRun` flag; see `scripts/ops/carry-forward-dryrun.example.mts`.
5. Only then ship the change to live through a startup hook (§5).

To confirm live hasn't moved since the copy, compare `model_jobs.version` (it's logged on apply).

## 5. One-time startup hooks (how data changes reach live)

**Where they run:** `server/_core/index.ts`, when self-hosted, runs them before serving.

- Each hook reads one encrypted package from R2 named by an env var.
- Each is idempotent via a `settings` marker (hash of the package), so re-running is a no-op.

| Env var             | Function           | Package contents                                                                                                                                                                                         |
| ------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IMPORT_EXPORT_KEY` | `runStartupImport` | App CSV export → full import. Refuses if any job exists (already used; do not reuse)                                                                                                                     |
| `IMPORT_ATTACH_KEY` | `runStartupAttach` | `manifest.json` + `files/` (kinds below)                                                                                                                                                                 |
| `IMPORT_STAIRS_KEY` | `runStartupStairs` | `stairs.json` = `{projectId, flights:[…]}`. Merges by flight id: replaces matching flights and **appends them at the end**, removes empty "New flight" placeholders, validates with `stairFlightsSchema` |

**Attach manifest kinds** (`server/services/exportImport.ts`). Every file entry needs `path` and `sha256`, and all files are verified before anything is written.

| Kind            | Fields                                                                                                   | What it does                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `drawing`       | `revisionId`, `fileName`, `path`, `sha256`                                                               | Fills a revision **only if `fileKey IS NULL`**                                                |
| `model`         | `importId`, `path`, `sha256`                                                                             | Must match the recorded SHA-256; sets the import to ready                                     |
| `document`      | `projectId`, `name`, `category`, `revision`, `fileName`, `mimeType`, `notes`, `userId`, `path`, `sha256` | Inserts documents + versions; skips if the name already exists                                |
| `company_link`  | `projectId`, `companyName`, `companyType`, `role`                                                        | Finds or creates the company; links it once per role                                          |
| `user_delete`   | `userId`, `email`                                                                                        | Email must match; never user 1. Hard-deletes if nothing references the user, else deactivates |
| `stair_rename`  | `projectId`, `flightId`, `name`, `sourceAppend`                                                          | Changes the name and appends to the source only                                               |
| `carry_forward` | `projectId`, `userId`, `note`                                                                            | Job-wide carry-forward with original milestone dates (§7)                                     |

Document categories (`shared/domain.ts`) include `erection_drawings`, `correspondence` and `other`.

**Ship procedure:**

1. Build the package directory.
2. `node scripts/ops/pack-upload-import.mjs <dir> imports/<name>.sbbk`
3. `railway variables --service web --set IMPORT_ATTACH_KEY=imports/<name>.sbbk`. This triggers a deploy; use `--skip-deploys` when following with `railway up`.
4. Wait for the `[attach]` / `[stairs]` log line: `until railway logs --service web | grep -q '<line>'; do sleep 10; done`. Foreground `sleep` chains are blocked.
5. **Cleanup, every time:**
   - `railway variable delete <VAR> --service web`
   - `railway redeploy --service web -y`
   - `node scripts/ops/r2-objects.mjs imports/<name>.sbbk` (deletes the package and lists what's left)
6. Confirm no `IMPORT_*` or `BACKUP_INTERVAL_DAYS` variable remains and that `/api/local/status` returns 200.

**Current state:** no `IMPORT_*` variables are set, and `imports/` in R2 is empty.

## 6. Live data state

**Jobs**

| Job                                | Id     | Notes                                                                                                                   |
| ---------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------- |
| 25-014 Madison Rose Elementary     | 1      | GC McCarthy Construction; fabricator McCarthy Self-Perform Steel; detailer SOL                                          |
| 26-004 CAMI (UA, downtown Phoenix) | 330001 | GC McCarthy; fabricator McCarthy Self-Perform; detailer HIQ Design Inc.; architect SmithGroup; EOR Martin White Griffis |
| 26-006 TSMC Shade Structure        | 300001 | GC **Okland Construction**; fabricator S&H Steel; detailer SOL. TSMC IFC model attached                                 |
| 26-000 Shop                        | 270001 | —                                                                                                                       |

CTS Lonestar is deferred ("can wait"); its zip is not imported.

**Drawings and documents**

- Madison/TSMC: 224 revisions have PDFs.
- CAMI: 33 revisions have PDFs, plus **E3201–E3214 Rev 0** attached 11/10 (Stair 2).
- Documents: the 45 originals, plus Madison crane/lift plans and CAMI Stair 2 items (below).
- **Madison Documents → Erection Drawings:** 11 crane/lift plan PDFs (~147 MB), named `Crane Plan – <folder> – <file>`.
  - Nick chose to **keep all**, including superseded revisions and the "BLDG C 75 Ton" plan sitting in the Building B folder.
- **CAMI Documents:**
  - Erection Drawings: "Stair 2 – Stringers & Frames Only, E3201–E3214 (Rev 0)" and "Stair 2 – All Rails (Rev 1)" (297 pp).
  - Erection Drawings (earlier): the Stair 2 piece-marks PDF.
  - Correspondence: "Steel Door 372-2 – Exhibit (L3 Mech Yard Screen Wall)".

**Users:** the duplicate "ADMIN" account (user 2, n.lortz@fmsteel.net) was deleted. Nick is user 1.

**CAMI stair builder** (`model_jobs.data.stairs`, job 330001): 31 flights; `model_jobs.version` was 53 after the last change.

- **Stair 1:** 14 flights, verified against the shop drawings. Landing offset is +2.96 for all flights; an earlier table had the sign wrong on even flights, now fixed.
- **Stair 2:** 14 flights, all verified 11/10 against E3201–E3214 Rev 0 and the E3209 section: risers, rise, treads and elevations. Plan position and landing sizes are approximate (±6").

| Flights | Run     | Marks                                                     |
| ------- | ------- | --------------------------------------------------------- |
| 1–6     | L1 → L3 | ST3014, ST3021, ST3016, ST3022, **ST3009** ⚠, ST3019     |
| 7–14    | L3 → L7 | ST3017 (lower) / ST3020 (upper); ST3023 on the top flight |

- ⚠ **ST3009:** E3203 plan says 9 equal treads = 8'-3"; E3209 section says 8T = 7'-4". The model uses the section; flagged to Nick to count treads at delivery.
- Flights 13–14: E3207 has conflicting UP/DOWN labels; noted in the flight source.
- Rails/cables on Stair 2 are ON HOLD except the cane rail.
- **Stair 3:** 3 flights, verified. Top elevation is 16'-2 1/4" per E3302 section A.
- **Stair builder vs. tracking:**
  - Stair-builder flights produce `manual:` pieces, which have **no** erection records.
  - Erection tracking on CAMI uses `cami:` pieces from the CAMI draft model. Their fingerprint is `[cfg.cami.sourceKey, pieceKey]`; `sourceKey` changes only when someone re-runs the CAMI draft builder by hand and saves.
  - So editing stair-builder flights or attaching drawing PDFs does **not** make tracked pieces out of date.

## 7. Erection/verification workspace (Round 6 history + my changes)

**History storage:** tables `model_workspace_pieces` (state, with `events:[]`), `model_workspace_events` (append-only) and `model_workspace_receipts` (migration 0013).

**Bulk path:** `model.workspaceEvent` with `bulk:true` (`server/routers/model.ts`).

- Up to 500 pieces and up to 4 extra stages per call.
- Lenient mode: skips pieces with a mismatched fingerprint or an out-of-date record, returning them in `skipped`.
- Milestones already in the requested state count as `unchanged` and write no event.
- The client sends stable request ids per 500-piece chunk and retries once.
- The strict contract still applies to non-bulk saves. A receipt replay returns `{version}` only.

**Client** (`client/src/features/model/VerificationWorkspace.tsx`):

- Bulk panel with milestone chips and presets.
- "Select all matching", shift-click ranges, chunked saves, and a persistent result banner.
- `data.ts` uses `keepPreviousData`, which fixed the "not saving" remount.

**Carry-forward fix (`8574c2e`):**

- Carried milestones now keep their **original field date**: the latest genuine stage event per stage, ignoring copies whose note starts `Carried forward from the previous`.
- Helpers: `originalStageDates` and `carriedStage` in `server/services/modelHistory.ts`.
- `jobCatalog()` was extracted from `workspaceEvent` and is exported from the router.
- Live run 11/10 on CAMI:
  - 137 dates corrected on Nick's earlier bulk carry-forward.
  - 264 pieces and 298 milestones carried, 0 without an original date, 0 orphaned.
  - Afterwards all 403 CAMI records are current. Dates are delivered 11/02 or 11/09 and erected 11/09.
  - Nick's own 84 new marks from 11/10 are untouched.

## 8. Gotchas learned

1. Some source files use CRLF. Normalize, edit, then restore CRLF; or use Python with `newline=''`.
2. `railway variable delete` does not redeploy. Always follow it with `railway redeploy --service web -y`.
3. A Railway volume cannot be resized from the CLI or API; Nick does it in the dashboard (volume → Settings).
4. Mirror the local test DB mock: `@tanstack/react-query` mocks in tests need `keepPreviousData`.
5. Local MySQL in the container sleeps between sessions: `service mysql start`. Initialize a throwaway test instance with `mysqld --initialize-insecure` on port 33079.
6. Export import notes:
   - `model_jobs` has no id column; it is keyed by projectId.
   - Imported `model_imports` start failed with an empty fileKey until a `model` attach.
   - Revision fileKeys were nulled on import, which is why `drawing` attach fills only null keys.
7. When `mysql -N` dumps JSON, use `--raw`, or backslashes get doubled.
8. Never put `.env`, `local-data` or credentials in source zips. `.railwayignore` and `.dockerignore` exclude them.

## 9. Open items (waiting on Nick)

| #   | Severity | Item                                                                                                                                                                                                      |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 🟡       | Madison revisions not yet received: **E3301 R2, E3302 R1, D9 R2, E6301 R1, EP6002 R1**. Attach as new revisions; check the revision workflow first, because the `drawing` kind only fills empty file keys |
| 2   | 🟡       | **NCR #017** (Madison), not received                                                                                                                                                                      |
| 3   | 🟡       | **Labor rates** in Resources: Nick enters them or sends them to load                                                                                                                                      |
| 4   | 🟡       | Forced backup to capture the 11/10 carry-forward and Stair 2 work: offered, no answer (weekly run ~11/17 otherwise)                                                                                       |
| 5   | ⚪       | Optional: Gallery Storefront and Courtyard CAMI drawings via Drawings → Import                                                                                                                            |
| 6   | ⚪       | CTS Lonestar job import, deferred by Nick                                                                                                                                                                 |
| 7   | ⚪       | Railway Config-as-Code is deprecated 2026-12-01. We don't use `railway.json` (removed), so no action                                                                                                      |

Field flags already given to Nick, for reference only:

- **ST3009** tread count.
- **Stair 2 rails on hold.**
- **Door 372-2:** confirm hinge/door supply and field-weld scope, and price it as a change if it adds scope.

## 10. Repair-package workflow (Rounds 5/6/7)

Nick periodically sends a repair package: checksums JSON, an assessment, a repaired source zip and a review zip.

1. Verify the checksums.
2. Merge onto this tree, keeping the self-hosted, backup, import-hook, bulk-workspace and carry-forward changes.
3. Run the full test suite, including the DB suites.
4. Rehearse on a restored copy (§4): load every screen and check for no errors.
5. Deploy with `railway up`, check the logs (migrations, listening, backup enabled) and health, then send Nick a source zip matching live.

## 11. Changes after this handoff was written (2026-11-10 → 11-11)

Live commit moves with each deploy; `git log` is the record. In order:

1. Trust audit and fixes: EAC rule (`server/engine/projection.ts`), lift-plan weights are hints (`estimateLb`), labor rate rule (`server/services/laborRates.ts`), $0-labor block and re-price, labor report uses posted cost. Backups now daily, keep 14.
2. Equipment pricing by hour / day used / day / week / month / best rate (`shared/equipmentPricing.ts`, migration 0018); rentals accrue from bookings (`server/services/equipmentRental.ts`).
3. Number boxes are decimal text inputs (`NumberInput` in `client/src/components/ks/Controls.tsx`).
4. 3D viewer wheel is cooperative inside scrolling pages; file/print links reuse named tabs (`client/src/lib/links.ts`).
5. Assistant, first release (`docs/ASSISTANT.md`, migration 0019). **Waiting on Nick:** `ANTHROPIC_API_KEY` in Railway; model id unverified against the real API until then.

Open audit items: erected milestones vs tons erected (design decision), % complete drives earned revenue with 0 planned tons, audit log for financial fields, lift-plan site inputs. Audit doc: "SteelBuild Pro Trust Audit" artifact. Memory design: "SteelBuild Pro Assistant Memory Design" artifact.

## 12. Hardening release (2026-11-13). Built and tested, NOT deployed

Three commits on top of live `8f1c124` (verified as live: a local build produced the same asset file names the live site serves). Deploying needs a Railway login, which the 11/13 session did not have.

**What changed**

1. Graceful shutdown (`server/_core/shutdown.ts`): on SIGTERM the server stops accepting, finishes requests in progress (10 s, `SHUTDOWN_GRACE_MS`), then exits. **Railway kills at 0 s by default, so this only works once `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15` is set on web.**
2. `/api/ready` (`server/_core/readiness.ts`): 200 only when MySQL answers; 503 while stopping. Body carries `backup`: `ok | pending | stale | failed | off`. `/api/health` is unchanged. Point the uptime monitor at `/api/ready` and alert on non-200 or on the words `failed` / `stale`.
3. Request size (`server/_core/bodyLimit.ts`): 50 MB only with a valid session; 1 MB otherwise (sign-in, REST API tokens).
4. Backup failure (`server/services/backupAlert.ts`): in-app notice to active administrators, at most one a day; state shown on `/api/ready`.
5. Sign-in limiter (`server/local.ts`): a signed `sb_known_device` cookie (180 days) exempts browsers that have signed in before from the site-wide 60/min ceiling. Per-address 10/min still applies.
6. Unknown `/api/*` paths return 404 JSON. CSP header added with `frame-ancestors`, `base-uri`, `object-src`, `form-action` only.
7. Dependencies: express 4.22.3, mysql2 3.24.6, drizzle-orm 0.45.4, drizzle-kit 0.31.11, axios 1.21.1, zod 4.6.7, @trpc 11.28.0, nanoid 5.1.16, @aws-sdk 3.1168.0; overrides for proxy-addr, lodash, lodash-es, dompurify. `pnpm audit --prod`: 2 critical / 26 high before, 0 / 0 after; 11 moderate remain (streamdown, exceljs chains).

**Evidence**

- `tsc` clean; 1,963 tests pass with the MySQL 8 suites (3 skipped), up from 1,948 on the baseline; production build clean.
- Rehearsed on the production build in self-hosted mode against MySQL 8: readiness, 404s, headers, sign-in, size limits, limiter flood, SIGTERM.
- Backup, verify and full restore round trip with the new S3 client against a local stand-in store. **Not run against R2.**
- 36 screens loaded in a headless browser on seeded demo data: no page errors, no failed app requests. **Not rehearsed on a restored copy of live data (§4).**

**Deploy checklist**

1. Force a backup first (§3).
2. Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15` with `--skip-deploys`, then `railway up --service web --detach`.
3. Check logs (migrations: none new; listening; backup enabled), then `/api/ready` returns 200 and, two minutes after boot, `"backup":"ok"`.
4. Run `node scripts/restore-offsite-backup.mjs --latest --verify-only` to prove the new S3 client against R2.
5. Rollback: redeploy the previous deployment in Railway. No schema change, so nothing to undo in the database.

**Still open**

- No git remote. Push this tree to a private GitHub repo.
- Full script/style CSP (needs a browser pass over the 3D viewer and PDF viewer).
- Backup before migrations at boot; container runs as root.
- `admin.loadDemo` (demo data) fails on the $0-labor rule added 11/11; `scripts/smoke.ts` also calls a removed `reports.dashboards`. Both pre-date this release.

## 13. Structural release (2026-11-14). DEPLOYED 2026-11-14 11:14 MST, together with §12

On top of the §12 hardening tree (source zip `75ad8d9`). No schema change. Live is source zip `steelbuild-pro-structural-0d975dc` plus this doc update; Railway deployment `75bb5a3e`.

**Deploy record (2026-11-14)**

1. Live before: deployment `ca49f127` (11/11 23:20 MST), no newer deploys, no `IMPORT_*` variables.
2. Forced backup `steelbuild/backup-2026-11-14T18-13-07-841Z.sbbk` (286.6 MB). `--latest --verify-only` from R2 with the new S3 client: 82 tables, 6,125 rows, 339 files, checksum OK.
3. `BACKUP_INTERVAL_DAYS` put back to `1` (it is set to 1 on live, not unset; `BACKUP_KEEP=14`). `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15` set.
4. Boot log: `[start] giving /data to user node`, `[start] running as node`, `[migrate] schema is current; no backup needed`, migrations applied, listening, backup enabled. No warnings or errors.
5. Live checks: `/api/ready` 200 with `"backup":"ok"`; page `no-cache` + brotli; hashed asset `immutable` 1 year; missing asset 404; unknown API path 404 JSON; Report-Only policy header present; the live entry script has the same name as the local build of this tree.
6. **Not checked from the deploy session** (no app sign-in, no shell in the container): opening a stored drawing/document and uploading a file as a signed-in user. Both depend on `/data` now being owned by `node`. Nick to confirm; if either fails, set `RUN_AS_ROOT=true` on web (triggers a redeploy) and report.
7. Rollback target if needed: redeploy `b26d3718` (the 11/11 source, redeployed 11/14 for the forced backup).

**What changed**

| #   | Severity | Change                                                                                                                                                                                                                                                                                                                                                    | Where                                                                                                  |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | 🔴       | A database outage no longer signs everyone out. Before: any error while checking the session (MySQL not answering) was reported as "please sign in", and the browser replaced the screen with the sign-in page, losing whatever was being typed. Now tRPC answers 503 with a plain message and the screen stays. A missing or bad session still gets 401  | `server/_core/context.ts`, `shared/const.ts`                                                           |
| 2   | 🔴       | A tab left open across a deploy recovers by itself. Before: a missing `/assets/*` script was answered with the app page and a 200, so the next screen opened showed "An unexpected error occurred". Now a missing asset is a 404, and the browser reloads once to pick up the new build (never offline, never on `/field-offline`, at most once a minute) | `server/_core/staticFiles.ts`, `client/src/lib/staleBuild.ts`                                          |
| 3   | 🟠       | Backup before a schema change. The start script takes an off-site backup when, and only when, this boot has migrations to apply, and refuses to migrate if that backup fails. `MIGRATE_WITHOUT_BACKUP=true` overrides for one deploy. No backup configured: warns and migrates as before                                                                  | `server/services/preMigrationBackup.ts`, `server/cli/preMigrationBackup.ts`, `scripts/start-hosted.sh` |
| 4   | 🟠       | The container no longer runs as root. The start script hands `/data` to the `node` user and drops privileges with `setpriv`. If anything about that fails it stays root and logs a `[start] WARNING`. `RUN_AS_ROOT=true` skips it                                                                                                                         | `scripts/start-hosted.sh`, `Dockerfile`                                                                |
| 5   | 🟠       | Error safety net. A rejected `async` Express route becomes a 500 for that request instead of an unhandled rejection that ends the process; a last error handler answers without stack traces; unhandled rejections are logged; an uncaught exception finishes requests in progress and exits 1. Latent risk: no crash was reproduced with the old code    | `server/_core/errors.ts`, `server/_core/shutdown.ts`                                                   |
| 6   | 🟡       | Responses are compressed (brotli/gzip). Hashed assets are cached for a year; the page, service worker and other unhashed files are revalidated on every load                                                                                                                                                                                              | `server/_core/index.ts`, `server/_core/staticFiles.ts`                                                 |
| 7   | 🟡       | Two fewer SQL statements per API call: the "last seen" stamp is refreshed every 5 minutes, not on every request                                                                                                                                                                                                                                           | `server/_core/sdk.ts`                                                                                  |
| 8   | 🟡       | Full Content-Security-Policy, stage one: sent as **Report-Only** on pages. Nothing is blocked. Each distinct violation is logged once as `csp_violation`. zod's `new Function` compilation is turned off in the browser so the policy needs no `unsafe-eval`                                                                                              | `server/_core/csp.ts`, `client/src/lib/zodConfig.ts`                                                   |
| 9   | 🟡       | "Load demo data" works again (crew role was named "Apprentice", the preset is "Apprentice Ironworker", so labor had no rate). It now checks the rates before writing anything                                                                                                                                                                             | `server/services/demo.ts`                                                                              |
| 10  | ⚪       | `pnpm check` also type-checks `scripts/` (`tsconfig.scripts.json`). 19 errors fixed there, including `scripts/smoke.ts` (removed `reports.dashboards` → `boards.list` / `boards.get`) and `scripts/workspace-qa.ts` (missing `requestId`)                                                                                                                 | `package.json`, `scripts/`                                                                             |
| 11  | ⚪       | `TZ=UTC` pinned in the image                                                                                                                                                                                                                                                                                                                              | `Dockerfile`                                                                                           |

New dependency: `compression` (+ `@types/compression`). `pnpm audit --prod`: 0 critical, 0 high.

**Evidence**

- `tsc` clean for app and scripts. 1,989 tests pass with the MySQL 8 suites (3 skipped), up from 1,963. `multi-process-recovery` 8/8. Production build clean.
- Rehearsed on the production build, started through `scripts/start-hosted.sh` as root, self-hosted mode, MySQL 8:
  - Dropped to `node`; a root-owned file already in the data folder was handed over.
  - Schema one migration behind, backup store down: boot refused, schema untouched, server not started.
  - Same, store up: backup uploaded, migration applied, server started; `restore-offsite-backup.mjs --latest --verify-only` passed on that backup (local stand-in store, **not R2**).
  - MySQL killed under the running server: signed-in tRPC call 503 with the new message, no session 401, `/api/ready` 503, process stayed up and recovered by itself when MySQL returned.
  - 57 screens (all job tabs, all admin sections) in headless Chrome on demo data: no page errors, no failed requests. Repeated with the full policy **enforced** by a test proxy: same result, zero violations.
  - Deploy simulated in the browser (lazy script answered 404): one automatic reload, screen opened, no error screen.
- **Not rehearsed:** on Railway itself (volume ownership, `setpriv` in the real image: the Docker image was not built here), against R2, on a restored copy of live data (§4), or with a real IFC model / drawing PDF open under the enforced policy.

**Deploy checklist (replaces the one in §12; use for the next release)**

1. Force a backup first (§3).
2. `railway variables --service web --set RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15 --skip-deploys`, then `railway up --service web --detach`.
3. Logs, in order: `[start] running as node` (a `[start] WARNING ... staying root` line means item 4 fell back; the app still runs), `[migrate] schema is current; no backup needed`, migrations, `Server listening`, `[backup] off-site backup enabled`.
4. `/api/ready` returns 200; two minutes after boot `"backup":"ok"`. The next scheduled backup proves `/data` is readable by `node`.
5. `node scripts/restore-offsite-backup.mjs --latest --verify-only` against R2.
6. Upload one photo or document in the app (proves `/data` is writable by `node`).
7. Rollback: redeploy the previous deployment. No schema change. Files written by `node` stay readable by root, so nothing to undo on the volume.

**After a week of normal use (enforcing the policy)**

1. `railway logs --service web | grep csp_violation`. Open a model, a drawing PDF and an Excel export first so those viewers are covered.
2. If quiet: in `server/_core/csp.ts` send the same string as `Content-Security-Policy` and drop the short policy in `server/local.ts`. If not: add the reported origin/keyword to `fullPolicy`, redeploy, repeat.

**Still open**

- No git remote. Push this tree to a private GitHub repo; `.github/workflows/verify.yml` then runs every check above on each push.
- Stored-file and export routes (`/api/drawings/...`, `/api/model-imports/...`, `/api/admin/export.zip`, `/manus-storage/...`) still answer 401 during a database outage. No redirect follows from those, so a file fails to load and loads on retry.
- Desktop edition only: the MySQL driver converts dates in the machine's local zone while the session is UTC. Consistent on one machine; do not change without a data migration. Hosted is unaffected (`TZ=UTC`).
- The page loads Inter / IBM Plex Mono from Google Fonts; offline it falls back to system fonts.
- Carried from §11: erected milestones vs tons erected, earned revenue with 0 planned tons, audit log for financial fields, lift-plan site inputs.

## 14. Follow-up release (2026-11-16). DEPLOYED 2026-11-16 22:28 MST

On top of §13. No schema change. Live is Railway deployment `f316df34`; rollback target `75bb5a3e` (§13).

**Deploy record:** forced backup `steelbuild/backup-2026-11-17T05-26-36-253Z.sbbk`, verified from R2 (82 tables, 6,139 rows, 339 files, checksum OK); `BACKUP_INTERVAL_DAYS` back to `1`. Boot log `[start] running as node`, `[migrate] schema is current`, listening, backup enabled; no warnings. Live after deploy: `/api/ready` 200; enforced policy header on pages; the sign-in page loaded in headless Chrome with no violations, bundled Inter loaded, no request to any other host; live entry script name matches the local build. Signed-in screens were not checked on live (no app sign-in from the deploy session).

**Live between 11/14 and 11/16 (checked before this release)**

- Deployment `75bb5a3e` ran the whole period: no restarts, no `request_error`, `unhandled_rejection`, `csp_violation` or `[start] WARNING` lines.
- Daily backups ran 11/15 and 11/16 as the `node` user with all 339 files: `/data` is readable after the root drop.
- Full restore from R2 proven for the first time with the new S3 client: backup `2026-11-16T19:17Z` restored into a local MySQL, row counts match on all 82 tables (6,139 rows).

**What changed**

| #   | Severity | Change                                                                                                                                                                                                            | Where                                             |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 1   | 🟠       | The page Content-Security-Policy is now **enforced** (was Report-Only). Violations are still logged as `csp_violation`. `CSP_REPORT_ONLY=true` on web switches back to reporting without blocking, no code change | `server/_core/csp.ts`                             |
| 2   | 🟡       | Fonts ship with the app (`@fontsource/inter`, `@fontsource/ibm-plex-mono`, Latin subset). The page loads nothing from another host: fonts work offline in the field and the policy allows no outside origin       | `client/src/main.tsx`, `client/index.html`        |
| 3   | 🟡       | Drawing, model, stored-file and export routes answer 503 (not 401) when the session cannot be checked because the database is not answering                                                                       | `server/_core/authFailure.ts` and the four routes |

**Evidence (rehearsed on a restored copy of live data, §4, production build)**

- 121 screens (every tab of all five jobs, every admin section) with the policy enforced: no page errors, no failed requests, no violations.
- TSMC IFC model opened in the 3D viewer (WebAssembly reader and both workers loaded); a real drawing sheet opened in the PDF viewer; an Excel workbook built and downloaded in the page. No violations.
- Bundled fonts load; the page requests no outside host.
- Local MySQL killed under the server: signed-in drawing, model and export requests 503, no session 401, recovered when MySQL returned.
- `tsc` clean; 1,992 tests pass with the MySQL 8 suites (3 skipped).
- **Not rehearsed:** the Assistant panel answering under the enforced policy (no API key on the copy), and "PDF with markups" export.

> **Checked 2026-12-05:** the live company site serves `Content-Security-Policy-Report-Only`, so
> `CSP_REPORT_ONLY=true` is set on the live service and the policy is not blocking anything there.
> The marketing site enforces its own policy. Decide and record whether to enforce (priority item 2).

**If a screen misbehaves after this release**

1. `railway logs --service web | grep csp_violation` names the directive and what was blocked.
2. `railway variables --service web --set CSP_REPORT_ONLY=true` (redeploys) turns blocking off while it is fixed.

**Still open**

- No git remote (unchanged; the most important open item).
- Carried from §11: erected milestones vs tons erected, earned revenue with 0 planned tons, audit log for financial fields, lift-plan site inputs. These need Nick's decision, not code alone.
- Desktop edition date-zone note from §13.

## 15. Schedule of values and pay applications (2026-11-21). DEPLOYED 2026-11-21 10:31 MST

**Deploy record:** Railway deployment `8c2041c8`; rollback target `f316df34` (§14; the three new tables are ignored by the older code). First real use of the pre-migration backup: boot log `[migrate] schema changes pending (0020_sov_pay_apps); taking an off-site backup first`, then `pre-migration backup uploaded: steelbuild/backup-2026-11-21T17-31-21-250Z.sbbk (372.8 MB)`, migrations applied, listening. That backup verified from R2: 82 tables, 7,514 rows, 667 files, checksum OK. Live after deploy: `/api/ready` 200, entry script matches the local build, `sov.get` answers 401 without a session (procedure is live). Not checked on live: the screens as a signed-in user (rehearsed on the copy only). No SOV data was loaded on live; Nick enters it.

On top of §14. **Schema change:** migration `0020_sov_pay_apps` adds three tables (`sov_lines`, `pay_apps`, `pay_app_lines`); nothing existing is altered.

**Where:** job → Financials → "Schedule of values" and "Pay applications" panels. Seeing them needs financial access on the job; changing them needs edit rights on the job as well.

**What it does**

1. SOV lines in two sections (base contract, change orders): add one at a time, or "Paste lines" from the spreadsheet (description + value columns; a leading item number is fine). A banner shows when the base lines do not add up to the job's contract value.
2. Pay applications numbered 1, 2, 3…, each with period-to date, application date and its own retainage rates (carried from the previous application; the first starts at the job's rate).
3. Continuation sheet in G703 column order (A item, B description, C scheduled value, D from previous, E this period, F stored, G total to date, %, H balance, I retainage) and the nine-line summary of the cover sheet. Enter dollars under This period, or a percent complete to date in "Set %".
4. "Mark submitted" locks an application; the next one can only be started after that. Only the latest application can be reopened or deleted. A line that has been billed cannot be deleted.
5. CSV download of the sheet and summary for pasting into the GC's form. SOV and pay application tables are in the admin CSV export and are removed with the job.

**Deliberately not changed:** the Financials KPIs. "Billed to date", "Retainage held" and "Earned revenue" still come from invoiced time/expenses and job % complete, not from pay applications. Decision for Nick (see below).

**Code:** `shared/payApp.ts` (math, used by server and screen), `server/routers/sov.ts`, `client/src/features/financials/ScheduleOfValues.tsx`, `drizzle/0020_sov_pay_apps.sql`.

**Evidence**

- The math reproduces the submitted CAMI application no. 1 (McCarthy 004924-0049) to the dollar: sum 454,387; completed 79,852; retainage 3,993; payment due 75,859; balance to finish 378,528; column H total 374,535.
- 2,004 tests pass with the MySQL 8 suites (3 skipped), including the SOV API against real MySQL (locking, carry-forward into application 2, cross-job and permission checks).
- Rehearsed on a restored copy of live data: migration 0020 applied to the live schema; in headless Chrome under the enforced policy the CAMI SOV was pasted, a line added/edited/deleted, application no. 1 entered, saved, exported and marked submitted, with the screen showing the same figures as the PDF. 121 screens clean afterwards.

**Found in live data while rehearsing (Nick to resolve)**

- CAMI job contract value is $454,687 in the app; the pay application says $454,387 ($300 apart).
- CAMI job retainage is 10% in the app; the pay application uses 5%.
- Madison (25-014) and Shop have contract value $0.

**Open decisions**

- Should "Billed to date" / "Retainage held" on Financials come from pay applications once a job has them?
- Should lump-sum earned revenue follow SOV % complete instead of job % complete?
- Link approved change orders in Logs to change order SOV lines (today they are entered separately).

## 16. Assistant upgrade: project manager's assistant (2026-11-22). DEPLOYED 2026-11-22 19:46 MST

**Deploy record:** Railway deployment `7333d991`; rollback target `8c2041c8` (§15). No schema change (`[migrate] schema is current`). Same-day off-site backup before deploy: `backup-2026-11-22T17-31-54-658Z.sbbk` (372.8 MB, 85 tables, 667 files). Live after deploy: `/api/ready` 200, entry script matches the local build, `assistant.status` answers 401 without a session, CSP header present. Not checked on live: the panel as a signed-in user (rehearsed on a copy of live data only).

On top of §15. Full description, settings and limits: `docs/ASSISTANT.md`.

**What changed**

1. Lookups went from a handful to 36, covering the whole app: financials, SOV and pay applications, expenses, schedule, baselines, erection status and pieces, daily reports, deliveries, lift plans, RFIs / submittals / change orders / NCRs / delay notices, comments, activity, crews, equipment, approvals, company profile. All through the user's own permissions.
2. Reads the text of drawing sheets and job documents (PDF, spreadsheet, text).
3. Answers trade and code questions from its own knowledge, labelled as general practice.
4. Web search for current information (weather, code text, product data), with sources listed under the answer.
5. Drafts (RFIs, notices, emails, reports) in a copyable block, with bracketed placeholders for anything the app does not hold.
6. Exact calculator. Prompt caching. Cost estimate now counts cache and search use.
7. Panel: starter questions, wider layout, copy buttons, conversation kept for the browser tab.

**Evidence**

- 2,022 tests pass with the MySQL 8 suites (3 skipped). New: `chat.loop.test.ts` runs a full turn against a scripted provider (lookup, paused web search, cited answer, no-access lookup, web-search-refused fallback, round limit, length limit, budget stop).
- Rehearsed on a restored copy of live data with the real API key (passed from Railway into the process, never printed or stored): 9 real questions answered: CAMI status, Stair 2 Level 4 embeds from the sheets, DN-001 delay notice draft, Phoenix forecast via web search, OSHA Subpart R, all-jobs overdue list with arithmetic, and a GC email draft in the browser panel. Model `claude-sonnet-5-5` and web search both work on this API account. 121 screens clean under the enforced CSP. Local copy deleted afterwards.
- Cost of the rehearsal: $1.27 for 25 provider calls. Light question 3 to 5 cents; whole-job status or multi-sheet read 25 to 35 cents. The rehearsal ran on a copy, so live `assistant_usage` does not include it; the API account was charged.

**Fixed during rehearsal:** a search term that was not on a sheet returned an empty result, and the model reported 13 readable sheets as unreadable. A short file now returns its whole text on a miss.

**What the Assistant surfaced in live data (Nick to act on; not verified beyond the app's own records)**

- CAMI pay application no. 1 bills Stair 2 at 61% ($73,552) while the schedule shows Stair 2 at 13.3%; Stair 1 is complete on the schedule and billed $0. Period-to date reads year 0026.
- CAMI DN-001 is still "Identified" (event 11/6, 72-hour window in the app), with no labor or crane rate; NCR-001 open past 11/10.
- CAMI daily reports stop at 11/10 (that one is a draft).
- CAMI deadline 1/29/2027 vs projected finish 4/21/2027.
- Madison Rose: 48.5% complete vs 96% planned; Load 001 late since 11/6; no delay notice logged.

**Open items**

- Drawings are read as text only. Linework, drawn dimensions and scanned sets need vision (not built).
- No write actions yet (it drafts; it does not create the RFI or send the notice).
- Still limited to `ASSISTANT_USER_IDS=1`.
- Monthly stop is $50; raise `ASSISTANT_MONTHLY_BUDGET_USD` if heavy use is expected.

## 17. Notes (2026-11-22). DEPLOYED 2026-11-22 20:17 MST

**Deploy record:** Railway deployment `72dbca3f`; rollback target `7333d991` (§16; the new table is ignored by the older code). Pre-migration backup ran: `steelbuild/backup-2026-11-23T03-16-18-230Z.sbbk` (394.3 MB), then migration 0021 applied, listening. Live after deploy: `/api/ready` 200, entry script matches the local build, `notes.list` answers 401 without a session. Not checked on live: the screens as a signed-in user (rehearsed on the copy only). That backup was not separately verified from R2.

On top of §16. **Schema change:** migration `0021_user_notes` adds one table (`user_notes`); nothing existing is altered.

**Where:** sidebar → Notes (every note, general and per job, with a notebook picker and filter), and a Notes tab on each job.

**What it does**

1. A running log: type, save (button or Ctrl+Enter), and the note is stamped with date and time. Newest on top, grouped by day.
2. Pin a note to the top, edit (shows "edited"), delete (with confirm), search.
3. Unsent text is kept on the device per notebook. The box clears at send; if the save fails the text is put back.
4. Notes are private to their author. A job note also needs access to that job. Another person's note answers "not found".
5. The Assistant can read the signed-in user's notes (`my_notes` lookup, 37 lookups now).
6. Notes are in the admin CSV export (`user_notes`, so an administrator's export contains everyone's notes) and are removed with their job.

**Code:** `server/routers/notes.ts`, `client/src/features/notes/NotesLog.tsx`, `client/src/pages/Notes.tsx`, `client/src/pages/job/Notes.tsx`, `drizzle/0021_user_notes.sql`.

**Evidence:** 2,026 tests pass with the MySQL 8 suites (3 skipped), including `notes.mysql.test.ts` (order, pin, edit, literal search, privacy, job access, size limits). Rehearsed on a restored copy of live data: migration applied; in headless Chrome under the enforced policy: add, Ctrl+Enter, edit, pin, draft across reload, search, all-notes page, two rapid sends, failed save restores text, delete. 121 screens clean. Copy deleted.

**Not built:** shared/team notes, attachments or photos on a note, turning a note into a task or log item.

## 18. Stair builder: simpler entry with "where to find it" (2026-11-22). DEPLOYED 2026-11-22 20:47 MST

**Deploy record:** Railway deployment `0fbb7a0c`; rollback target `72dbca3f` (§17). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live: the screen as a signed-in user.

**Queued by Nick 11/22, not started:** (a) 3D model builder / auto builder: model is inaccurate and piece types are missing; (b) UI/UX pass: audit every screen, then phone/field use, job screens and navigation, visual polish.

On top of §17. No schema change; stored flights are unchanged (still decimal feet in `model_jobs.data.stairs`).

**What changed (job → Model → Stair builder)**

1. The flight form is three numbered steps in the order the numbers are read: **1 Heights** (section/elevation sheet), **2 Size** (plan sheet), **3 Position**, then **4 Checked**. A progress strip and a "Next: …" line say what is still missing.
2. Lengths are typed as printed: `10'-1"`, `47'-0`, `EL. +31'-6"`, `8.25`. A value that is not a length is flagged and not stored.
3. Every box says what the number is, which view it is on, and what the callout looks like. Each step lists this job's sheets of that kind as buttons, narrowed to the flight's own stair when the name says "Stair 2".
4. The riser and tread the numbers work out to are shown, with a warning outside riser 4"–7" or tread under 11" (common IBC egress figures; the drawings govern).
5. Direction is four arrow buttons (or degrees). "How to build a stair (5 steps)" replaces the old caution paragraph.

**Code:** `shared/stairGuide.ts` (+ test), `client/src/features/model/StairFlightForm.tsx`, `StairWorkbench.tsx`.

**Evidence:** 2,033 tests pass with the MySQL 8 suites (3 skipped). On a restored copy of live data in headless Chrome: the saved CAMI Stair 1 flight displays as 0'-0" / 7'-11-5/8" / 11'-11" / 14 risers; a new flight entered as printed computed 12 risers at 7", 11 treads at 11"; bad entry flagged; draft discarded, nothing saved. 121 screens clean. Copy deleted.

**Not changed:** the drawing panel on the left (calibration, tracing, note buttons) and the 3D geometry. Saving an edited flight on live was not exercised in rehearsal.

## 19. 3D model: stairs from the Stair builder are in the job's 3D model (2026-11-22). DEPLOYED 2026-11-22 21:15 MST

**Deploy record:** Railway deployment `9f8b1250`; rollback target `0fbb7a0c` (§18). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user.

On top of §18. No schema change. Two optional fields were added to a stair flight in `model_jobs.data.stairs` (`mark`, `stringerShape`); flights saved before are valid as they are.

**What was wrong (found on a copy of live data):** the 3D model view built only framing placed from plans. CAMI showed 15 of 509 read pieces (the generator yard) and listed 28 sheets as "stair sheet — model it in the Stair builder", but the 31 flights built there never appeared in the 3D model. Catalina (stairs and misc. steel, 215 pieces) showed an empty model and told the user to run the Auto builder, which cannot place stair sheets.

**What changed**

1. Job → Model → 3D model now includes every drawable flight from the Stair builder. Each stair (grouped by "Stair N" in the flight name) is set down east of the framing with a 20 ft gap, in stair order, south edges aligned. Flights of one stair keep their positions relative to each other. They are NOT at their real place in the building: the Stair builder has no building grid.
2. Each stair is a choice in the level filter. "Accepted only" shows checked flights. A sequence filter hides stairs.
3. Stringers are labeled with their mark (new "Stringer mark" box, else a mark found in the flight name such as ST3017) and a drawing-style size (HSS12X2X5/16). Treads, landings and rails are drawn but not labeled or sized: they are illustrative.
4. New "Stringer type": HSS tube, channel or plate.
5. Selecting a stair piece shows its flight, elevations and source sheet, with "Edit in the Stair builder". Stair pieces are left out of bulk review actions.
6. Empty model: plain explanation and an "Open the Stair builder" button when the job has stair sheets.

**Code:** `client/src/features/model/combinedModel.ts` (+ test), `Model3D.tsx`, `stairModel.ts`, `three/labels.ts`, `shared/stairs.ts` (`inchFraction`, `stringerMark`, `stringerSize`, `stairGroup`), `StairFlightForm.tsx`.

**Evidence:** 2,038 tests pass with the MySQL 8 suites (3 skipped). On a restored copy of live data in headless Chrome (software WebGL): CAMI shows Stair 1 (14 flights), Stair 2 (14) and Stair 3 (3) beside the generator yard; level filter, plan view, piece details and the Stair builder link work; Catalina's empty state opens the Stair builder; Madison (no stairs) unchanged. 121 screens clean.

**Still inaccurate or missing (not done)**

- Stairs are not at their building location, and the Auto builder view and Verification workspace do not show them.
- 23 leftover draft flights on CAMI ("… continuation") have no heights or size and are not drawn; Nick to finish or remove them.
- Not modeled for stairs: landing framing and beams, posts/columns (C3007, C3008), hanger rods, embeds and base plates, real rail geometry, pan or FRPS tread type.
- Pieces read from detail, section and elevation sheets are counted but not placed. Weights: CAMI has a weight on 48 of 509 pieces, Catalina 129 of 215, Madison 836 of 1,743.
- The CAMI draft model (Auto builder → CAMI profile) is still a separate view.

## 20. UI pass 1: phone job screens (2026-11-22). DEPLOYED 2026-11-22 21:28 MST

**Deploy record:** Railway deployment `476c5390`; rollback target `9f8b1250` (§19). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user or on a real phone.

On top of §19. No schema change. First pass of the UI/UX work Nick asked for (audit, phone/field use, job navigation, polish). Measured on a 390 px phone screen with CAMI.

| #   | Severity | Before                                                                                                                                  | Now                                                                                                                                                                                                    | Where                                                   |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| 1   | 🔴       | The job header (buttons, title, facts strip, tabs) used about 300 px on every tab; on Sequences & Tasks the list started below the fold | Facts strip shows on Overview only; other tabs get one line (schedule health, finish vs due). Pin and Reforecast are icon buttons on a phone. Task list starts about 340 px down instead of off screen | `client/src/pages/job/JobLayout.tsx`                    |
| 2   | 🔴       | 17 job tabs in a row that scrolls sideways with no cue; the open tab could be off screen                                                | The open tab is scrolled into view, edges fade where there is more, and a section picker (grid icon, native list) jumps to any tab. Same behaviour on every tab strip (Model sub-tabs)                 | `client/src/components/ks/ScrollTabs.tsx`, `Layout.tsx` |
| 3   | 🟠       | Task filters took a full phone screen                                                                                                   | Folded behind a Filters button on a phone; unchanged on desktop                                                                                                                                        | `client/src/pages/job/Tasks.tsx`                        |
| 4   | 🟠       | KPI cards one per row on a phone                                                                                                        | Two per row, tighter type: five job KPIs fit on the first screen                                                                                                                                       | `Layout.tsx` (`Kpi`), `Overview.tsx`, `Portfolio.tsx`   |
| 5   | 🟡       | Tick boxes on phone screens were stretched to 14 × 48 px by the tap-target rule                                                         | Normal 14 × 14 box with a larger invisible tap area                                                                                                                                                    | `client/src/index.css`                                  |

**Evidence:** 2,038 tests pass (3 skipped). In headless Chrome on a copy of live data: phone screenshots before and after; section picker navigates and the open tab is in view; filters fold/unfold; tick box toggles; desktop job header, filters and labels unchanged; 121 desktop screens clean. Copy deleted.

**Audit findings not yet fixed**

- Tables on a phone (daily report register, logs, deliveries, timesheet) scroll sideways; they need card layouts for field use.
- Sequences & Tasks on a phone is the desktop grid; it needs a simple list with progress entry.
- Text under 12 px: about 60 items on Portfolio and 90 on Sequences & Tasks.
- Desktop: 100+ controls under 32 px on Sequences & Tasks; long helper paragraphs on Model screens; no dark-mode pass was done.
- Not reviewed yet: admin screens, Reports, Dashboards, Bids, Resources, Equipment, Lift plans, the 3D viewer controls on a phone.

## 21. UI pass 2: list tables become cards on a phone (2026-11-22). DEPLOYED 2026-11-22 21:53 MST

**Deploy record:** Railway deployment `67a0c74a`; rollback target `476c5390` (§20). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user or on a real phone.

On top of §20. No schema change.

**What changed:** `CardTable` (`client/src/components/ks/CardTable.tsx`, CSS under "Card tables" in `client/src/index.css`). Below 768 px each row is a card: the first column is the heading, every other cell is labeled from its column heading, two values per line, long text full width. At 768 px and up it is the same table as before. Applied to 12 tables: job Daily Reports register, Deliveries, Documents (2), Jobs list, My Work (2), Expenses, Approvals queues (3), and the Logs table (`LogTable`).

**Evidence:** 2,038 tests pass (3 skipped). On a copy of live data at 390 px: Daily Reports, Deliveries, Documents, Jobs and My Work render as cards with every cell labeled, no sideways scroll on the table or the page; tapping a report card opens the report; desktop table unchanged; 121 desktop screens clean. Copy deleted.

**Not seen in rehearsal (no rows on the copy or not reached):** Logs table, Expenses and Approvals as cards. Opening a job from a Jobs card was not confirmed by the test (the row has no link inside it; it opens on a row tap, the same way the report card does).

**Still open from the audit:** Sequences & Tasks and Timesheet on a phone are still desktop grids; small text on Portfolio and Sequences & Tasks; admin, Reports, Dashboards, Bids, Resources, Equipment, Lift plans and dark mode not reviewed; table rows open on click only (no keyboard path).

## 22. 3D model: choose which model to view (2026-11-23). DEPLOYED 2026-11-23 16:00 MST

**Deploy record:** Railway deployment `25b2c0bb`; rollback target `67a0c74a` (§21). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user.

On top of §21. No schema change.

**Problem (Nick, 11/23):** when a job has a model built from the 2D drawings and an uploaded IFC, the 3D model view drew both on top of each other with no way to see one alone.

**What changed (job → Model → 3D model)**

1. A "Model to view" switch: **Built from drawings**, **Uploaded model**, **Both**. It appears only when the job has both a built model and a ready upload (IFC or GLB). Jobs with one of them look as before.
2. One model shows at a time. First visit shows the uploaded model; the choice is remembered per job on that device (`localStorage`, key `sb-model-source:<job id>`). It is not saved to the server, so each person and device chooses their own.
3. Selection, picking and the bulk bar follow what is shown. With "Uploaded model" the built pieces are hidden (review and bulk actions apply to the built model only, and a line says so). With "Built from drawings" the upload is hidden.
4. "Loading the uploaded model…" shows while the file is being read in the browser. If the upload's "Show model" box is off and "Uploaded model" is chosen, the view says so instead of showing an empty scene.
5. The per-file "Show model" boxes under Imported models still pick which uploaded files are in the uploaded model.

**Code:** `client/src/features/model/combinedModel.ts` (`modelSource`, + test), `Model3D.tsx`.

**Evidence:** 2,040 tests pass with the MySQL 8 suites (3 skipped). On a restored copy of live data in headless Chrome, TSMC (400 built pieces, 33 columns, one 13.1 MB IFC with 386 elements): first open shows the IFC alone; Built from drawings shows the 400 pieces with no IFC; Both overlays them; the choice survives a reload; switched-off upload shows the message. CAMI and Madison (no upload) show no switch. 121 screens clean. Copy deleted.

**Also:** the PDF-reading tests got a 30 s timeout; the first one timed out once at 6.7 s under a full parallel run (passes in 0.5 s alone).

**Not changed:** the Verification & erection workspace and the Auto builder view do not have the switch. The level and sequence filters apply to the built model only.

## 23. Schedule (Gantt): faster entry and a cleaner chart (2026-11-23). DEPLOYED 2026-11-23 18:09 MST

**Deploy record:** Railway deployment `f4e7691d`; rollback target `25b2c0bb` (§22). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user.

On top of §22. No schema change. Screen: job → Schedule.

**Entry**

1. **Quick add box** above the grid. One line per task: `Erect Building A, 5d, 12/1` (name, then days and start if known; commas or tabs). Enter adds it and the cursor stays in the box for the next one. `0d` or `MS: name` makes a milestone. Pasting a multi-line list (also straight from a spreadsheet) adds one task per line, in order, up to 100. New tasks go after the open row at the same level, else at the end; each follows the last. A bad line is named and nothing is added; if the server refuses part-way, what was not added stays in the box.
2. A start typed before the job's start date is held at the job start by the scheduler; the box now says so.
3. **Date shortcuts in the grid's Start and Finish cells:** `t` / `today`, `tom`, `+3`, `-2` (work days from the cell's current date, skipping weekends and holidays).
4. **Typed-in columns are together and visible:** WBS, Task, Days, Start, Finish, %, then Crew and Health. The grid pane opens wide enough for all of them (before, Start, Finish and % were hidden behind the chart). A width dragged with the divider is remembered on the device.

**Look**

5. Time scale has two bands: month and year on top (the label stays in view while scrolling), day-of-month below. "Week of" under every column is gone.
6. Task names are written beside their bars ("Bar labels" button turns them off; remembered). The "0 t / 0 t" tag shows only on sequences that have tons.
7. Rows are 40 px instead of 48 px (about 20% more rows on screen). Dependency lines are thinner and lighter; the selected one is still bold.

**Code:** `client/src/features/gantt/editing.ts` (`parseDateEntry`, `shiftWorkDays`, `parseQuickTask(s)`, `entryWidth`, column order), `model.ts` (`rulerSpans`, `ROW_HEIGHT`), `Timeline.tsx`, `WbsGrid.tsx`, `useGridEditor.ts`, `client/src/pages/job/Schedule.tsx`. Tests: `entry.test.ts`.

**Evidence:** 2,049 tests pass with the MySQL 8 suites (3 skipped). On a restored copy of live data in headless Chrome (Catalina and Madison): quick add of one task with days and start, a second entry landing right after the first, a three-line pasted list, a bad line rejected, `+2` in a Start cell moving two work days, all typed-in columns inside the pane, labels on and off, month band and 40 px rows; the job-start note appeared for a 12/1 start on a job starting 12/7. 121 screens clean. Test rows removed; copy deleted.

**Not exercised in rehearsal:** dragging and resizing bars, drawing a dependency, percent drag, row drag-reorder, full screen, and the phone layout of this screen. Their geometry all derives from the same row-height constant, and the unit tests for them pass.

**Known gaps:** "Fit project" does not leave room for the labels of the last bars (they clip at the right edge). The chart still opens at the job's first date, not at today. No undo for a pasted list (delete the rows).

## 24. Schedule readiness gates (2026-11-23). DEPLOYED 2026-11-23 19:13 MST

**Deploy record:** Railway deployment `80578245`; rollback target `f4e7691d` (§23). Pre-migration backup ran: `steelbuild/backup-2026-11-24T02-12-22-416Z.sbbk` (410.2 MB), then migration 0022 applied. Live after deploy: `/api/ready` 200, entry script matches the local build, `readiness.list` answers 401 without a session. Not checked on live as a signed-in user. That backup was not separately verified from R2.

On top of §23. First of four pieces taken from Nick's standalone "SteelBuild Pro Schedule" prototype (HTML file, 11/23): readiness gates, why-late explanations, fast entry tools, import/export. Nick chose all four, gates entered on the schedule AND linkable to app records, and the app's own look (not the prototype's).

**Schema change:** migration `0022_schedule_readiness` adds `readiness_records`, `task_gates` and a nullable `tasks.driver` column. Nothing existing is altered; older code ignores all three.

**What it does (job → Schedule)**

1. **Readiness records** in four kinds: drawing approval, material, fabrication, site readiness. Each has a name, status (three states per kind, e.g. Not ordered / On order / Received), a forecast date and, when complete, an actual date.
2. A record is attached to tasks as a **gate**. An open gate with a forecast date holds its tasks until the work day after that date; the scheduler does this, so successors move too. Completed gates hold nothing. Started tasks are not moved. A later Start-No-Earlier-Than still wins; manual tasks ignore gates.
3. A record can **follow an app record** on the same job: a delivery (complete when Received; forecast = promised, else need date; short or damaged loads stay open), a log item such as a submittal or RFI (complete when closed; forecast = due date), or a drawing sheet (complete when Released). The entered forecast date is the fallback when the app record has none.
4. **Ready column** with D · M · F · S chips per task: grey not tracked, green done, amber open and on time, red outline "?" open with no date, solid red open and holding the task. Click the chips to open that task's gates.
5. **Blocked**: an open gate is what sets the start, or the task starts within ten work days with a gate still open. Shown as a badge beside the task name, counted on the Readiness button, and available as a "Blocked tasks" filter.
6. **Readiness dialog** (toolbar): every record, what it gates, add / edit / delete, tick the tasks it holds.
7. The scheduler now records **what set each task's start** in `tasks.driver` (`pred:<id>:<type>:<lag>`, `gate:<recordId>`, `snet`, `mso`, `mfo`, `actual`, `manual`, `start`). It is filled the next time a job is rescheduled (any schedule edit, Reforecast, or the daily re-forecast). The why-late piece will read it.

**Code:** `shared/readiness.ts`, `server/services/readiness.ts`, `server/routers/readiness.ts`, `server/engine/scheduler.ts` (`holdUntil`, `driver`), `server/services/recompute.ts`, `server/routers/tasks.ts` (`list` returns `readiness`), `client/src/features/gantt/Readiness.tsx`, `Schedule.tsx`, `WbsGrid.tsx`. Records are in the admin CSV export and are removed with their job; a task's gates go when it is deleted or becomes a summary row.

**Evidence:** 2,058 tests pass with the MySQL 8 suites (3 skipped), including `readiness.mysql.test.ts` on real MySQL (a Friday forecast moves the task to Monday; a slipped forecast moves it again; complete releases it; a linked delivery drives status; cross-job links, tasks and records refused; summary rows refused; read-only users can view, not change) and scheduler tests for gate holds and drivers. Rehearsed on a restored copy of live data (migration applied to the live schema) in headless Chrome on Catalina: record added, task moved 12/7 → 12/21 and showed Blocked, toolbar count and filter, chips opened the task's gates, complete released it, 28 drawing sheets offered for linking, record deleted. 121 screens clean. Copy deleted.

**Not built from the prototype's readiness:** a gate driven by another activity's finish (use a dependency), the cross-job Readiness tab, readiness in the Look-ahead and Portfolio screens, and the Assistant does not read readiness yet.

**Queued from the prototype (Nick confirmed all):** why-late explanations and impact after edits; predecessor text column, steel package template, undo/redo; MS Project XML import and CSV/JSON export.

## 25. Schedule: why a task is where it is, and what an edit moved (2026-11-23). DEPLOYED 2026-11-23 19:25 MST

**Deploy record:** Railway deployment `1a950002`; rollback target `80578245` (§24). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build, log line `[jobs] daily reforecast: 5 jobs` (the one-time reschedule ran on live). Not checked on live as a signed-in user.

On top of §24. Second piece from Nick's schedule prototype. No schema change (uses `tasks.driver` from §24).

1. **Why line.** Click any cell of a task on job → Schedule and a line above the grid says why it starts when it does. It walks the driving chain back to a root cause: a predecessor (with link type and lag, and that predecessor's own driver), a readiness gate ("waiting on material: Load 004 (On order, forecast Dec 18)"), a constraint, typed-in manual dates, work already started, or the job start. It leads with "Finish +5d vs baseline" when a baseline is active, and with Critical or the float.
2. **What moved.** After any schedule change, a notice lists how many tasks moved, the three biggest, and the job finish before and after ("Job finish +3d (Dec 16 → Dec 21)"), or "Job finish unchanged".
3. **One-time reschedule of every job after deploy** (`FORECAST_RULE` is now `eac2+driver1`), so every task has a driver without anyone pressing Reforecast.

**Code:** `shared/scheduleWhy.ts` (+ test), `client/src/pages/job/Schedule.tsx`, `server/jobs/index.ts`.

**Evidence:** 2,063 tests pass (3 skipped). On a restored copy of live data: the boot sweep rescheduled 5 jobs and all 56 leaf tasks got a driver (21 started, 11 predecessor, 10 constraint, 14 job start); Why lines read correctly on Madison and Catalina tasks; changing a duration from 5 to 8 days reported "4 tasks moved … Job finish +3d (Dec 16 → Dec 21)"; a material gate showed as the cause. 121 screens clean. Copy deleted.

**Not built from the prototype here:** "moved since last update period", duration-growth wording ("duration grew 5→8d"), and Why text in the bar tooltip and the Assistant.

## 26. Schedule: predecessors column, steel package, undo/redo (2026-11-23). DEPLOYED 2026-11-23 19:43 MST

**Deploy record:** Railway deployment `abf253b4`; rollback target `1a950002` (§25, which has the first-click bug). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user.

On top of §25. Third piece from Nick's schedule prototype. No schema change.

1. **Predecessors column.** Shows each task's links as text ("1.2, 3.1SS+2"). Click to type them: WBS numbers, optional SS / FF / SF (FS if left out), optional lag (+2, -1 work days). Empty removes all links. Unknown numbers, summary rows, self-links and loops are named and nothing is saved. Links from other jobs are kept and shown as "+1 other job". The prototype used row numbers; the app uses WBS numbers because that is the number on screen.
2. **Steel package** button. Inserts one erection sequence at the end of the schedule: a summary row and 12 linked tasks (detailing, shops submitted, review, shops returned, scrub, released for fabrication, material, fabrication, delivery, erection, bolt-up, punch), or 18 with joists and deck. A "site ready" readiness record is created and gates Erection. The prototype's "driven by" readiness records are ordinary links here (material → fabrication, fabrication → delivery → erection).
3. **Undo / redo** (buttons, Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z) for edits made on the screen in the current visit: grid cells, quick-added tasks, predecessors, an inserted package. Each undo is a normal change on the server, so the schedule recalculates. Up to 50 steps; cleared when leaving the job. Adding tasks and inserting a package can be undone but not redone.

**Fix in this release (bug in §25, live for about half an hour):** the Why line appeared the moment a cell was clicked and pushed the grid down under the pointer, so the first click on a cell did not open it for editing. The line now has a fixed height and is always shown (two lines; hover for the full text).

**Code:** `shared/predecessors.ts` (+ test), `server/routers/tasks.ts` (`setPredecessors`, `insertPackage`), `client/src/features/gantt/ScheduleTools.tsx`, `useGridEditor.ts` (`onCommitted`), `Schedule.tsx`.

**Evidence:** 2,070 tests pass with the MySQL 8 suites (3 skipped), including predecessors and package insert on real MySQL (replace returns the previous set; loop, other-job and self links refused with links unchanged; 12 tasks, 12 links, site gate on Erection). On a restored copy of live data in headless Chrome (Catalina): typed "2.1, 1.3SS+2" and the task moved 12/7 → 12/16; bad entry explained; undo and redo of predecessors; duration 5 → 9, Ctrl+Z back to 5, Ctrl+Y to 9; package inserted (13 rows) and undone (rows and readiness record gone); quick add undone. The earlier entry tests still pass. 121 screens clean. Copy deleted.

**Not covered by undo:** dragging or resizing bars, links drawn on the chart, row reorder / indent / delete, bulk actions, readiness records, edits in the task drawer.

## 27. Schedule: MS Project import, CSV and JSON export (2026-11-23). DEPLOYED 2026-11-23 20:00 MST

**Deploy record:** Railway deployment `f6a0e38e`; rollback target `abf253b4` (§26). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user.

On top of §26. Fourth and last piece from Nick's schedule prototype. No schema change.

1. **Import** button (job → Schedule, needs `task.edit`). Pick an MS Project XML file (File, Save As, XML Format). The file is read in the browser; the dialog shows the task, milestone and link counts and lists what will be left out before anything is saved. On Import, everything is added under one new summary row, "Imported: <title>", at the end of the job's schedule. Existing tasks are not changed. One undo step removes the whole import (or delete the summary row).
2. **What comes across:** outline (summary rows), names, durations (converted with the file's minutes per day), milestones, links with type (FS / SS / FF / SF) and lag in work days, percent complete, and the three constraints the app has (Must Start On, Start No Earlier Than, Finish No Later Than).
3. **What does not:** resources and assignments, calendars, actual dates, baselines, costs, notes; links to or from summary rows (the app links detail tasks only); other constraint kinds (imported as As Soon As Possible). The dialog names each of these with a count. **Dates are not copied:** the app recalculates them on the job's calendar from links, durations and constraints, so a task with no predecessor and no constraint starts at the job start date, and dates can differ from the MS Project file.
4. **Limits:** 2,000 tasks and 30 MB per file. The server checks the file again (duplicate ids, parent order, links to missing or summary tasks, loops) and refuses the whole import with the reason.
5. **Export** button (anyone who can see the schedule). **CSV:** one row per task: WBS, task, kind, summary, days, start, finish, percent, predecessors as text, total float, critical, what sets the start, open readiness count, blocked, and one column per readiness kind. Cells that start with = + - @ are prefixed so a spreadsheet does not run them as formulas. **JSON:** tasks, links, readiness records, task gates and the calendar. Export is what is loaded on screen for the job, ignoring search and filter.

**Different from the prototype:** it had no server and replaced the whole schedule on import; here an import is added beside what exists. Its JSON import (reload a saved file) is not built, because the app saves to the database and backups cover restore. The MS Project baseline is not imported.

**Code:** `shared/scheduleExchange.ts` (small XML reader, `parseMsProject`, `csvCell`, `toCsv`; + test), `server/routers/tasks.ts` (`importSchedule`), `server/routers/importSchedule.mysql.test.ts`, `client/src/features/gantt/ScheduleTools.tsx` (`ImportDialog`, `exportSchedule`, `scheduleCsv`), `Schedule.tsx` toolbar.

**Evidence:** 2,078 tests pass with the MySQL 8 suites (3 skipped), including the import on real MySQL (WBS under the new row, dates from links and lag, existing task untouched, delete removes tasks and links; duplicate, out-of-order, missing-task, summary-link and loop files refused with nothing written; read-only user refused). On a restored copy of live data in headless Chrome (CAMI): CSV export 28 tasks + header; JSON export 28 tasks, 4 links; an HTML file refused with the reason and the Import button disabled; a generated 36-task MS Project file previewed (36 tasks, 6 milestones, 29 links, 1 summary link left out), imported (28 → 65 rows), Start No Earlier Than 2/1/27 honoured, undone (65 → 28); buttons reachable at phone width; no console errors. Earlier schedule tests rerun: the only failures are two checks in my scripts that hard-code dates. Copy deleted.

**Not verified:** a file saved by real MS Project (the test file was generated to the published format; Nick's prototype used the same field rules). Primavera P6 XML is not supported. Import was not tried on a phone.

## 28. Schedule: TBD dates (2026-11-23). DEPLOYED 2026-11-23 20:49 MST

**Deploy record:** Railway deployment `5585ab78`; rollback target `f6a0e38e` (§27). Pre-migration backup ran: `steelbuild/backup-2026-11-24T03-47-31-376Z.sbbk` (410.2 MB), then migration 0023 applied. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user. That backup was not separately verified from R2.

On top of §27. Nick, 11/23: "allow users to write in TBD in date boxes" (the GC's Madison Phase 2 schedule has rows with TBD dates, which the app could not hold).

**Schema change:** migration `0023_dates_tbd` adds `tasks.datesTbd` (boolean, default false). Nothing existing is altered; older code ignores it.

**What it does (job → Schedule)**

1. Type **TBD** (or TBA) in a task's Start or Finish cell. Both cells show TBD. Quick add takes it too: `Bldg. E Phase 2, TBD` or `Misc steel, 5d, TBD`. Task details has a "Dates TBD" box.
2. A TBD task is **left out of the schedule**: no dates, no bar, no float, not critical, health Future. It holds nothing linked after it (its successors are placed by their other links, constraints or the job start), and it is not in its summary row's dates or the job finish. Its duration, links and constraint are kept for when it gets a date.
3. A summary row shows TBD when every task under it is TBD. A summary row cannot be marked TBD itself.
4. **Off TBD:** type a date in Start (scheduled from that date), clear the cell (its links place it), untick the box, or record progress (a started task cannot be TBD; the server clears it).
5. Refused with a reason: TBD on a task that has started or has progress, and on a summary row.
6. The Why line explains a TBD task. CSV export writes TBD in Start and Finish; JSON carries `datesTbd`. Undo and redo cover it.

**Code:** `drizzle/0023_dates_tbd.sql`, `server/services/recompute.ts` (TBD rows are not passed to the scheduler; driver `tbd`), `server/routers/tasks.ts` (`create`, `update`), `client/src/features/gantt/editing.ts` (`isTbdEntry`, `isTbd`, `cellPatch`, quick add), `WbsGrid.tsx`, `shared/scheduleWhy.ts`, `client/src/features/tasks/TaskForm.tsx`, `ScheduleTools.tsx` (CSV).

**Evidence:** 2,085 tests pass with the MySQL 8 suites (3 skipped), including `datesTbd.mysql.test.ts` on real MySQL (a TBD task loses its dates, its successor moves from 1/12 back to the job start, the summary shrinks and goes TBD when all children are; a typed date, clearing, and progress each put it back; started task and summary refused; create with TBD). On a restored copy of live data (migration applied to the live schema) in headless Chrome on Madison: quick-added TBD task, TBD typed into a dated task's Start, undo and redo, a date typed on a TBD task, refusal on Building B (started), the details box, CSV. With a TBD task in place all 121 screens loaded clean. Copy deleted.

**Limits:** only the Schedule screen's date cells, quick add and task details take TBD; other date boxes in the app (deliveries, logs, readiness forecast dates) do not. MS Project import does not create TBD tasks. A TBD task still appears in Sequences & Tasks and My Work with blank dates. The chart shows nothing on a TBD row (no "TBD" marker on the bar side). The Assistant does not know about TBD.

## 29. Use the whole screen (2026-11-23). DEPLOYED 2026-11-23 21:38 MST

**Deploy record:** Railway deployment `10ecccda`; rollback target `5585ab78` (§28). No schema change. Live after deploy: `/api/ready` 200, entry script matches the local build. Not checked on live as a signed-in user.

On top of §28. Nick, 11/23: "app needs to utilize the entire screen". No schema change. Layout classes only.

1. **Width caps removed** from the pages that centred their content in a fixed-width column: Tools, Feet-inch calculator, Steel weight calculator, Notes (all jobs and per job), Getting started, the offline field page, and Admin → Data export. They now run edge to edge like the job screens. Tools shows its cards four across on very wide screens.
2. **Height caps removed.** The Schedule grid was capped at 740 px tall; it now fills the window (1,095 px on a 1440-tall screen). The 3D model, Auto builder, Stair builder, CAMI builder, Verification viewer and the drawing evidence pane were fixed at 520 to 650 px; they are now the window height less 260 px (min 320, max 1,600).
3. Short lines of help text keep their reading-width cap on purpose.

**Evidence:** 2,085 tests pass (3 skipped). On a restored copy of live data in headless Chrome: at 2560×1440 every changed page's content spans 269 to 2539 px (sidebar ends at 248) with no sideways scroll; viewers are 1,180 px tall at 1440, 508 at 1366×768, 584 on a 390×844 phone; 121 screens clean. Copy deleted.

**Not changed:** the Board's column area (already sized to the window), dialogs and drawers (fixed widths by design), dashboards widgets (fixed 230 px charts), the lift planner. Not checked on a real monitor or phone.
