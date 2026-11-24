# Local independence audit

The active app runs in LOCAL_MODE without Manus authentication, storage, AI or notification services. Existing business screens and permission rules are preserved.

## Corrections in this audit

- Expired sessions return to local sign-in instead of hosted OAuth.
- Local browsers ignore hosted preview credentials. Runtime configuration hides cloud service settings in local mode.
- Admin → People supports local passwords, email changes and password resets. Resetting a password invalidates existing sessions. Inactive and passive users cannot sign in.
- Owner notifications go to active administrators' in-app notifications, stored in local MySQL.
- Removed the development debug collector and hosted preview tooling from Vite.
- Existing local disk uploads, MySQL, background jobs and Tesseract drawing OCR remain local. Missing OCR does not trigger a cloud fallback.

## Verification

- TypeScript and production build passed; 373 unit tests across 32 files passed.
- With outbound Node HTTP disabled (loopback allowed), integration tests passed for local staff login, email changes, password resets, session revocation, duplicate email rejection, inactive accounts, owner notifications and runtime configuration.
- Under the same network guard, 69 drawing workflow checks and 27 task operation checks passed. These include real PDF storage/download, permissions, review transitions, revisions, markups, bulk actions, task moves, assignments and shifts.
- Actual drawing RPC selected offline OCR and read synthetic raster crops with fetch disabled.
- Database/API smoke checks passed for projects, schedules, baselines, deliveries, daily reports, financial summaries, workflow logs, comments, dashboards, resources, reports, timesheets, notifications and REST reads. Unsupported no-op REST update returned the expected 400.
- Browser checks loaded Portfolio, My Work, Jobs, Logs, Bids, Resources, Timesheet, Expenses, Approvals, Reports, Dashboards, Admin and API documentation without captured browser errors. The local password form was verified.
- Tests used steelbuild_local_test and synthetic fixtures, separate from the user's database and account.

## Scope and remaining distinctions

These are dependency and regression checks, not an exhaustive test of every possible business-data combination. Legacy cloud helpers remain in source for compatibility but active local paths bypass them. The local /manus-storage URL is a compatibility route served by this computer, not a Manus connection.

The offline reader recognizes title-block text; it is not a general engineering interpretation model. Review OCR results before importing.

Optional webhooks require their configured destination. Google Fonts remains an optional browser styling request; system font fallbacks work without it. Neither is a Manus requirement. Installing dependencies on a fresh computer requires internet once; installed OCR has no API fees.

The existing desktop shortcut points to this updated app. Its wiring was checked previously; executing the shortcut itself was blocked by automatic approval review, so a real desktop click has not been verified by the agent.
