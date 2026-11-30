# SteelBuild Pro — local edition

Open http://localhost:3107 and create your administrator account with your name, email, and a password of at least 12 characters. The email is a local username; no verification or Manus account is required. Only the first account can register. Administrators can add staff and set or reset their local passwords in Admin → People. A password reset invalidates existing sessions. Staff without passwords remain resource-only records.

After restarting Windows, double-click **Start SteelBuild Pro.cmd** in this folder. It starts MySQL in Ubuntu WSL, keeps WSL running, starts the app, and opens your browser when ready. Keep the launcher window open. If already running, open the URL directly.

Create your own jobs immediately. Optional sample jobs are available through the existing Admin demo-data control. QA records are in a separate test database, not your workspace.

## Local storage

### Desktop startup after restarting Windows

Double-click **SteelBuild Pro Local** on your desktop. The shortcut launches the app from its installed folder, starts Ubuntu WSL and MySQL, keeps the database running, and opens the browser after the app can query the database. OCR runs on demand using the installed Python/Tesseract engine. No terminal commands or Manus sign-in are required. This launches on a click; it does not automatically launch at Windows sign-in.

The launcher now detects locks left by a previous Windows boot or a dead launcher process and allows extra time for WSL/MySQL startup. Repeated clicks reuse a healthy app. Keep the app folder at its current location because the shortcut points there. Startup errors are logged in local-data/desktop-server-error.log.

Shortcut paths, installed OCR dependencies, MySQL startup configuration and launcher syntax were verified. Automatic approval review blocked the command for a simulated cold start and shortcut launch; an actual post-reboot click has not been verified by the agent.

- Passwords use salted scrypt hashes; signed HTTP-only session cookies last seven days.
- Application records are in the steelbuild_local MySQL database inside Ubuntu WSL.
- Uploads are in local-data/uploads. Drawing routes retain job permission checks. Internal file-download URLs are short-lived and signed.
- .env contains dedicated database credentials. local-data/session-secret contains the signing secret. Keep both private.
- The server listens on 127.0.0.1 only, for use on this computer.
- The existing interface, schema, business logic and permission rules are preserved.

Manus is not required for sign-in, ordinary app operations or uploads. The title-block reader now uses installed Tesseract neural OCR entirely offline; no Manus account, API key, or usage fee is required. Manual/PDF-text drawing import, viewing, markups and model features remain available. External integrations require reachable destinations. Old company data and uploaded files were not in the original ZIP and have not been recovered.

## Backups

Close other editing sessions and run `npm run backup:local` from this folder. It saves a SQL dump and uploads under local-data/backups/<timestamp>. Copy that complete folder to a backup drive. Backups contain project data and password hashes; keep them private. The source ZIP is not a data backup. Restore by importing database.sql into a fresh database and restoring its matching uploads folder. Back up existing records before any restore.

## Installation and development

This computer is already configured. On another Windows computer, install Node 22.12+, Ubuntu WSL and mysql-server inside Ubuntu. Install dependencies with `npx pnpm@10.34.9 install --frozen-lockfile`, then run `npm run setup:local`, `npm run build`, and `npm run start:local`. Setup creates a dedicated database/user and .env and refuses to overwrite an existing .env or database.

Use `npm run start:local` for normal use so MySQL stays running. `npm run dev` starts development mode when MySQL is already running. `npm run check` checks TypeScript and `npm test` runs unit tests.

The source archive excludes credentials, signing secrets, uploads, backups and node_modules. MySQL migrations install the original schema. The local credential table is installed idempotently at startup.

## Verification

- Production build and TypeScript checks passed.
- 373 unit tests across 32 files passed, including password hashing, path validation, signatures and cookies.
- HTTP checks passed for setup/login, session, invalid password, closed registration, cross-origin rejection, private uploads and logout.
- 69 drawing checks passed, including byte-for-byte PDF upload/download, permissions, reviews and holds.
- 27 task checks passed for moves, resource assignments, shifts and permissions.
- Database/API checks exercised jobs, tasks, baselines, deliveries, daily reports, financial summaries, logs, portfolio, resource planning, reports and timesheets. The existing REST no-op update test returned the expected 400.
- Browser login, dashboard, job creation with starter schedule, and persistence after reload were verified in an isolated QA database.
- Local database sessions use UTC to correct activity timestamps.

Cloud OAuth code remains for compatibility but is disabled in LOCAL_MODE. No public deployment was performed.

## Offline drawing reader

Open a job → Drawings → Import drawings. Load a PDF, scan or image, mark the Sheet no., Title and Revision boxes, and keep **Read offline (OCR)** enabled. Click **Read title blocks**, review the extracted rows, then add them to the register. Existing PDF text takes precedence when available. Scans are recognized by the local English Tesseract LSTM model. Saved revisions retain an offline-OCR source label.

Review results before importing: small, rotated, handwritten, blurred or complex revision-table text can be misread. The OCR score is a recognition signal, not a guarantee of correctness. This is title-block text recognition, not general engineering interpretation of the drawing. Crops are passed through memory to a local process and are not sent to external services or retained as temporary OCR files.

This computer already has the engine and English model installed in Ubuntu WSL. On another machine run `npm run setup:ocr` once (internet needed only to install the engine/model); subsequent reading works offline. The original cloud code is never selected while LOCAL_MODE=true, even if cloud credentials happen to exist. If the engine is missing, the import dialog reports the setup command instead of silently sending drawings to a cloud service.

Offline verification included raster-only fixtures with no embedded text, sheet/title/revision/date/description extraction, blank/invalid-image handling, permission checks, and disabled fetch calls. The browser import test used a synthetic scanned PDF in the separate QA database.
