# Import verification and erection tracking into Manus

This is the full updated SteelBuild Pro source. It includes the earlier CAMI automatic builder, reader/viewer improvements and local/offline edition, plus drawing verification and piece-by-piece field tracking for all model pieces.

## Paste this request into Manus

> Merge this source into my existing SteelBuild Pro app. Read VERIFICATION-ERECTION.md and preserve all projects, accounts, drawings/revisions, manual stairs, framing reads, generated CAMI models and hosted environment values. Integrate shared/workspace.ts, workspaceModel.ts, DrawingEvidencePane.tsx, PieceVerification.tsx and VerificationWorkspace.tsx with the model router, domain/data adapters and ModelTab. Preserve the server-owned workspace journal on every general model-settings save. Keep existing hosted authentication/storage and leave LOCAL_MODE disabled on the hosted app. Do not reset or replace the database, seed QA/demo records, or run local QA scripts against production. Install pinned dependencies, run npm run check, npm test and npm run build, then test Model → Verification & erection against my CAMI drawings. Verify detail linking, calibration, review/correction, individual and bulk milestones, photos, save/reload and stale revision/attachment handling. Show the updated preview before publishing.

## Deployment notes

Use pnpm 10.18.0 and the included lockfile. Rebuild from source; bundled dist is a locally tested build. Do not copy .env.example over Manus configuration. New workspace data is optional JSON in existing model_jobs; no new schema migration is required. General saveSettings preserves stored workspace history and workspaceEvent validates edits with server attribution and optimistic version checks.

Preserve the drawing-register fileKey metadata: attachment identity is needed to invalidate checks when a draft PDF changes at the same revision. Existing document upload permissions/storage handle photos. The workspace reads authenticated PDFs in the browser, adding no paid API dependency.

No live environment file, credentials, session secret, database export, drawing/photo uploads, node_modules or generated QA journal is included. QA scripts are development checks only and depend on an isolated local test database/work files; they are not deployment steps. Use the existing CAMI files in Manus.

Validation: 413 tests, TypeScript and production build passed; isolated database and browser workflow checks are documented in VERIFICATION-ERECTION.md. Hosted Manus deployment has not been exercised here.
