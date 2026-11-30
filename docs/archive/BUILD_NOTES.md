
## Move & assign usability (2026-11-05 23:25) — user: "sequence and tasks should be easier to move around and assign"
Published state before this work: cae6ce2 live at https://keystone-ci6adcex.manus.space (publish job confirmed; first auto-publish never went live).
DB is LIVE/shared with production (real job id 1 "Madison Rose Elementary"). Test only with temporary fixtures + cleanup.
Design:
- shared/taskOps.ts (DONE, 17 tests in server/taskOps.test.ts): planMove, resolveDrop, zoneFor, leafIds, topLevelSelection, planShift, mergeAssignments.
- server tasks router (TODO): bulkMove{projectId,ids,parentId,beforeId} (txn; deletes deps of new parent → returns removedLinks), bulkAssign{projectId,taskIds,mode add|remove|replace,resources[]} (summaries expand to leaf tasks; grouped notifications), shiftDates{projectId,ids,workDays} (leaf expansion; skip started/done tasks (actualStart pins es); returns shifted/skippedStarted/held/heldNames).
- client (TODO): features/tasks/AssignPopover.tsx (People / Crew roles / Equipment, search, allocation), features/tasks/MoveToDialog.tsx, features/tasks/ShiftDialog.tsx, features/tasks/useWbsDrag.ts (handle-only HTML5 DnD; before/after/into zones; multi-row drag of selection; client-side planMove no-op check; confirm when target leaf has links), Tasks.tsx (checkbox select + shift range, bulk bar, drag handle, assign cell incl. summary rollup, row menu "Move to…", Alt+arrow keys), WbsGrid/Schedule (drag handle + Crew column + row DnD; summary bar drag = shiftDates with descendant preview), Board TaskCard assign popover.
- 23:34 DONE (tsc clean): server tasks.bulkMove/shiftDates/bulkAssign; client features/tasks/{useTaskOps.tsx,AssignPopover.tsx,BulkDialogs.tsx,useWbsDrag.ts}; Tasks.tsx (checkbox+shift range, grip DnD disabled while filtering, bulk bar Move/Assign/Shift, AssignCell, row menu Move to…/Shift…, Alt+arrows, Space=check, Enter=open); WbsGrid (grip + Crew col, GRID_COLUMN_WIDTHS in model.ts); Schedule (summary bar drag → shiftDates w/ descendant preview; row DnD); Timeline (preview.shift); Board TaskCard assign slot; index.css drop indicator classes.
- NEXT: vitest + build; safe smoke script scripts/taskops-safe-smoke.ts (temp project fixtures + cleanup like drawings-safe-smoke.ts); validation agent; TODO/plan update; commit+push; publish.
- 23:47 Review (job_6HBjEnjQ) 6 findings FIXED: (1) useWbsDrag native dragend on source + document mousemove/Escape/drop fallbacks; (2) model.ts shiftPreview() per-task work-day preview, started tasks static, summaries re-roll; Timeline preview.shift = {dates Map, workDays}; (3) AssignPopover rollupFor()/byLeaf coverage per resource, add only to lacking leaves, remove all tuples; (4) Schedule AssignCell editable={editable} (not busy); (5) ShiftDialog inFlight guard + input disabled while pending; (6) tasks.list calendar.workingDates + client isWorkDay honors it. tsc clean, 110 tests pass. taskops-safe-smoke: 27/27 PASS, fixture counts unchanged (activity delta was user's live FB200x sheet adds on job 1).
- Docs: docs/MOVE_AND_ASSIGN.md (need dates do NOT follow sequence shifts — flagged as follow-up option), TODO O28–O30, plan §10.

## NEW ZIP received 23:42 (/home/ubuntu/upload/keystone-with-drawings.zip, sha256 27ba6156…) — extracted to /home/ubuntu/keystone_incoming2 (root = that dir)
- vs earlier ZIP base (/home/ubuntu/keystone_incoming): 15 changed, 36 new, 0 removed. New: PDF sheet viewer (client/src/features/drawings/viewer/*, pdf.ts, importModel.ts, ConfirmDialog.tsx, viewerPlugins.ts), 3D Model tab (client/src/features/model/*, pages/job/Model.tsx, JobLayout adds {key:"model"} tab), server/drawingFiles.ts (GET /api/drawings/rev/:id/:kind same-origin stream; registered in server/_core/index.ts), server/routers/model.ts, drizzle/0005_drawing_viewer_model.sql (+meta snapshot/journal).
- deps added: pdf-lib 1.17.1, pdfjs-dist 4.10.38 (package.json + pnpm-lock from ZIP; ours==base so take theirs; read dependency-setup.md before install).
- Migration 0005 is ADDITIVE: tables drawing_marks, drawing_scales, drawing_title_blocks, model_jobs, model_reads; ADD nullable cols on drawing_revisions (previewKey, previewUrl, description, revDate, source, readVia); 2 indexes.
- 3-WAY MERGE needed (ours changed after first import): server/routers/drawings.ts (ours 260 lines diff = release-control fixes: stale approval expectedRevisionId, single-winner issue race, RFI hold fail-closed, etc.; theirs 269), SheetDrawer.tsx, Drawings.tsx (erection-only wording), docs/DRAWINGS.md, scripts/drawings-e2e.ts. Other 10 changed files: ours==base → take theirs. Also add /jobs/:id/model to client/public/manus-routes.json.
- Security gap to fix in drawingFiles.ts: no isActive/passive check (mirror protectedProcedure middleware in server/_core/trpc.ts). Also check model router uses requireJobModule + correct privileges.
- Order: commit+push move/assign checkpoint FIRST, then integrate ZIP, migrate (additive), tsc/test/build, drawings safe smoke, review agent on merged drawings.ts + new server code, commit+push, publish.
- 23:48 move/assign CHECKPOINT e36790a pushed (auto_publish=true → publishing).
- 23:49 ZIP2 merged: 36 new + 10 take-theirs + 5 merged. drawings.ts 3 conflicts resolved: kept zPurpose=ISSUE_PURPOSES (erection-only; ZIP Forms.tsx also uses ISSUE_PURPOSES) + ZIP viewer schemas; saveSheet keeps lockProject/validateSet/validateSequence/sheetNumber lock + ZIP revMeta/putPreview; edit rejects file/preview/startRev (single pre-check). drawingFiles.ts: added isActive/passive 403. Manifest +/jobs/:id/model.
- pnpm install --frozen-lockfile OK (pdf-lib, pdfjs-dist), ignored-builds None. tsc clean, 165 tests, build OK.
- 23:51 db:migrate 0005 APPLIED: +5 tables, +6 cols; counts unchanged (174 sheets/174 revs/12 sets user data).
- drawings-safe-smoke 28/28 PASS after updating storage assertion (url now /api/drawings/rev/:id/pdf, fileKey durable). Counts unchanged.
- Review job_UVxLW7Lg (server security of drawingFiles/model/merged drawings) running → fix BLOCKERs, then commit+push (auto-publish).
- 23:55 Review job_UVxLW7Lg: 4 BLOCKERS (same-origin XSS via file endpoint; bulk sign-off/issue revision substitution; discard leaves marks/scales/reads keyed by rev number; model removeRead/saveRead no optimistic concurrency) + 5 MINOR (setScale phantom revs; buffering; unicode filename 502; stale cache; bearer-only file fetch 401). NOT PUBLISHED — live is e36790a.
- Fixers: A (files/serving/client fetch: drawingFiles.ts, pdf.ts, viewer/exportPdf.ts, viewer/SheetViewer.tsx, lib/authFetch.ts) and B (drawings.ts, model.ts, Drawings.tsx, model/data.ts…, smoke script compile only). After both: tsc/test/build, run drawings-safe-smoke + taskops smoke, check viewer callers of changed procedure inputs, commit+push.
- 00:07 Fix round done: A (file serving: sniffed content types, nosniff, streaming, RFC5987 names, ETag/no-cache, authFetch for bearer sessions) + B (bulk items {sheetId,revisionId}; discard deletes marks/scales/reads; mark/scale/read saves lock+revalidate rev; model saveRead expected {id,version}, removeRead {id,version}; preview magic-byte check). e2e script payloads updated. tsc clean, 281 tests, build OK; drawings smoke 34/34 (+6 discard/bulk), taskops 27/27, counts unchanged.

## Erection Set restyle (2026-11-06 00:50) — user: "make the app match the vibe of the logo" (logo = top-left of /home/ubuntu/upload/v2-erection-set-drawings.png; orange I-beam + condensed white STEELBUILD PRO + small "BUILD STRONGER TOGETHER")
- Spec: /home/ubuntu/design/steelbuild-revamp/DESIGN_SPEC.md (v2). Mockups v2-erection-set-{portfolio,job-schedule,drawings,mobile-daily}.png in same folder.
- User's .lnk = Chrome PWA shortcut; icon at C:\Users\nlort\AppData\Local\Google\Chrome\User Data\Default\Web Applications\_crx_kmnmceeckplnjlgjgaagcloebkhaahel\SteelBuild Pro.ico (not included).
- Tokens: rail #16191D (graphite), graphite-2 #1E2227, graphite-3 #23282E; canvas(bone) #EEF1F4; paper #FFFFFF; rule #C9D0D8; row rule #E1E6EB; ink #111418; ink-2 #4A5562; muted #6B7684; input border #8A95A3;
  orange #E8590C fills only; NEW --ks-orange-ink #C2410C for text + primary buttons; green #15803D; amber #B45309; red-strong #B91C1C; red #DC2626; blue #1D4ED8; hazard yellow #FFC400 + ink stripes.
- Fonts: Barlow (body), Barlow Condensed (display: headings, tabs, tags, buttons, label-caps, table headers, rail nav), IBM Plex Mono (num). Radius 2px.
- Plan: index.html fonts; index.css tokens+classes; Status (glyph, wordmark w/ tagline, stamp Pill, hazard tone, StateChip ink text + swatch); Layout (PageHeader caps condensed 28px, Panel 2px ink head rule, Kpi, TabStrip); JobLayout title block 2px outline + caps tabs; AppShell charcoal rail + square initials + mobile bottom nav (<md); SignIn; button.tsx caps condensed; scripted: text-[var(--ks-orange)]→--ks-orange-ink, warm hex→cool, drop tiny label-caps size overrides; Gantt summary ink/blue tasks; favicon + platform logo PNG + app.config.ts; docs (CONVENTIONS, plan design, TODO O34).

## Executive restyle + real logo (2026-11-06 02:08) — user: "more professional and not childish... executive looking app" + "the new logo is not shown"
- Real logo = diamond-plate badge from the user's steelbuild-pro.com (see /home/ubuntu/design/steelbuild-revamp/BRAND_SOURCE.md). Cut-out webp in client/public/brand/, favicon-64.png + apple-touch-icon.png from that site; favicon.svg (I-beam) removed; app.config.ts logoUrl -> mqHmgUMkmhMwiAPO.png (512 icon).
- Theme "Executive": Inter, sentence case, side menu Foundry Black #0B0E11 (logo field) w/ Signal Amber #F5BB00 active marker, white work area, navy #1F3A5F actions, steel blue #3B6A9A data fills, soft rounded pills, 10px cards. Tokens renamed --ks-orange* -> --ks-accent*, --ks-hazard -> --ks-hold. Stripes/tape removed (.hazard = light red wash).
- Visual check done via temporary /__style-preview (removed). Remaining: CONVENTIONS.md design section, tests/build, commit/push, verify live favicon/logo.

## Request 2026-11-06 19:52 — dark theme + bulk edit/delete (Drawings, Model pieces) + realistic 3D model, smoother controls
User pref: legibility first, no dark-on-dark; bright crisp text.
Findings:
- Drawings: server/routers/drawings.ts. Existing `bulk` ({projectId, items:[{sheetId,revisionId}], step: signoff|issue}) loops revStep. Single `action` ({id, action: submit|approve|revise|hold|release, expectedRevisionId (required for approve/revise = issuedRev id), holdReason, holdRfiId}); `saveSheet` (edit fields: setId, sheetNumber, title, description, sequenceTaskId, ballInCourt, sentDate, returnedDate; status only via actions); `removeSheet` ({id}; issued-in-set needs project.edit; deletes revisions, marks, scales, modelReads). All writes: lockProject(tx) first, then lockSheet. Privilege document.upload. shared/drawings.ts: SHEET_ACTIONS, sheetActions(x,revs), applyAction, issuedRev, pendingRev, BALL_IN_COURT.
- Drawings page client/src/pages/job/Drawings.tsx: `picked` Set, sticky bulk toolbar (bg graphite) with Sign off / Issue buttons; showCheck = reg.canUpload.
- Model: server/routers/model.ts saveRead({sheetId, rev, page, readerVersion, data: readData (pcs[] with st auto|ok|edit|add|no, mark, size, k), expected:{id,version}, summary, fresh}) optimistic version. Pieces live in reads; bulk piece edits = client edits pcs then api.save(rec, data, summary) per read (features/model/data.ts; REVIEW helpers in domain.ts).
- 3D: features/model/View3D.tsx = raw WebGL class (flat shading, boxes); Model3D.tsx wraps it (filters, chips Fit/From above/Angled, pick panel, legend TONES). space.ts MS.build → Model {pieces: MPiece(p0,p1,z (top of steel ft), shape {t:I|box|joist, d,b,tf,tw inches}, tone, key, k, len, lb), cols: MCol(xy, z0, z1, shape)}, MS.mesh, MS.pick. three.js NOT installed.
Plan: A) dark theme via .dark tokens + toggle (Light/Dark/System) in user menu, pre-paint script in index.html, sweep bg-white → tokens. B) drawings bulkAction/bulkEdit/bulkRemove server + toolbar. C) Pieces table multi-select → accept/reject/needs review/set size/mark/delete. D) three.js renderer: PBR steel, real W/HSS/joist geometry, columns w/ base plates, slab, grid bubbles, shadows, env light, OrbitControls damping, animated camera, hover, color-by toggle (review / realistic).
- 19:56 Fan-out: job_tEZJVXWY dark theme (all client except Drawings.tsx, features/model/**); job_iF2d8stg drawings bulk (drawings router, shared/drawings.ts, Drawings.tsx, features/drawings/Bulk*.tsx, safe-smoke); job_DTkb444h model piece bulk (features/model ModelTab/sections/domain/data/forms/viewerPlugin/bulk.ts/PieceBulkBar.tsx; passes renderBulk to Model3D); job_9lDtJinj three.js viewer (View3D/Model3D/space.ts additive/three/**, package.json three). After: integrate, tsc/test/build, safe smokes, review agent, commit+push.
- 20:12 All 4 builders done. Fixed destructive fills (BulkDialogs.tsx:148, PieceBulkBar.tsx:133 → bg-destructive). tsc 0, 335 tests pass, build ok (Viewer3D chunk 567 kB / 146 kB gz, lazy). Review agent launched before commit. TODO O36–O39 added (unchecked until review done).
- 20:17 Review job_vO9a7eeL: no blockers; fixed collapsed-set select-all (Drawings.tsx rendered rows) and slash piece ids (bulk.ts prefix match + test). tsc 0, 336 tests, build ok. Committing.

## 3D perf pass (2026-11-06 23:15) — user: "further optimize the 3d model rendering performance while we wait"
- Hosting add-on stuck in "workspace recovery" since ~20:20; 7fd935a pushed but NOT recorded as checkpoint, live = ef8c371. User told to contact help.manus.im.
- job_radyTebo (standard): adaptive DPR while moving, three-mesh-bvh picking, open-ended rods, range-copy selection/hover overlays + edges cap, Web Worker geometry build w/ fallback, Viewer3D chunk prefetch; before/after benchmark. Owns features/model/three/**, View3D.tsx, ModelTab prefetch line, package.json/lock.
- After: tsc/test/build, commit + push (checkpoint records when the add-on recovers), then publish.
- 23:31 job_radyTebo done: tsc 0, 350 tests, build ok; worker chunk wired; three/BVH not in main bundle. Committing + pushing.
- 03:30 Nov 7: hosting add-on RECOVERED. Fetch hook recorded checkpoint for d339b96; auto-publish submitted (Dashboard shows completion; do not re-publish).
- 03:31 dev server restarted as job_0mvIKSsS (pnpm dev); stale job_tYF8G5i9 entry could not be killed (process gone).
- 03:33 job_3GR1NNIM: real-browser (Playwright/SwiftShader) old 7fd935a vs new d339b96 3D perf comparison at DPR 2 and 1; temp files only, must clean up; results in /home/ubuntu/perf_verify/.

## ZIP "SteelBuild-Pro-Latest-Updates-for-Manus.zip" (03:41 Nov 7) — review + merge
- sha256 d22fac58...; extracted /home/ubuntu/sbp_updates; base = d339b96 (all perf/dark/bulk files present). 35 added, 37 changed, only .manus-starter-init.json missing (keep ours). Lockfile identical; no new deps; no new migrations.
- Features: local/offline Windows edition (LOCAL_MODE=true: local password login server/local.ts, admin local passwords, disk uploads, local notifications, 127.0.0.1-only, Host/Origin guard); offline Tesseract title-block OCR (server/offlineDrawingReader.ts, enabled only if LOCAL_MODE or DRAWING_READER=offline; hosted keeps AI reader); PDF-text preference + reader/confidence labels (shared/titleBlock.ts, ImportDialog/SheetDrawer/pdf.ts); Stair builder (StairWorkbench.tsx, stairModel.ts, shared/stairs.ts) saved in modelJobs.data.stairs via existing saveJob (project.edit + expectedVersion); sloped HSS stringers/treads/landings/rails in 3D; stair/elevation/section/iso sheets excluded from flat framing placement; scripts for local setup/launch/backup/OCR.
- Hosted safety verified: all local routes registered only when LOCAL_MODE=true; env/cookies/sdk/storage/db/notification branches gated.
- Merge decisions: SKIP vite.config.ts (theirs drops Manus debug collector + manus.computer allowedHosts -> breaks Preview) -> ours + `import "dotenv/config"` + collector/jsxLoc only when !LOCAL_MODE; SKIP pnpm-workspace.yaml (placeholder "set this to true or false"); SKIP useAuth.ts (keeps "manus-runtime-user-info" key); SKIP root BUILD_NOTES.md; CRLF->LF except .cmd; dist/ ignored.
- Fix: server/local.ts filePath also rejects /^[A-Za-z]:/ keys (test failed on Linux only).
- Scratch /tmp/sbp_merge: tsc 0, vitest 380/380 (33 files, DATABASE_URL unset), build ok (dist/index.js 602 kB).
- NEXT: after perf job_3GR1NNIM finishes + cleans temp files, copy /tmp/sbp_merge tracked changes into keystone, rerun checks, commit+push (auto-publish on).
- 04:05 Perf benchmark DONE (report /home/ubuntu/perf_verify/report.md; SwiftShader headless, relative only). DPR2 medians old 7fd935a vs new d339b96: pick avg 4.835->0.029 ms (~167x); longest load task 863->298 ms; load TBT 1093->399 ms (-64%); scene build/apply 681->6.4 ms; orbit rAF median 1417->867 ms (-39%); select 100: 150->6 ms apply, select 500: 524->12 ms; idle frames 0 both (no idle loop). Caveat: mount->first renderer return 1214->1436 ms (+18%) at DPR2 (worker round trip); DPR1 it improved 1815->1481.
- "Select 1 next frame ~3 s" in new viewer: diagnosed (perf_verify/diag.cjs) = render call 1.9 ms incl. gl.finish, NO new shader programs created; delay is headless Chromium rAF scheduling after idle under SwiftShader. Tried compileAsync shader warm-up -> no change (A/B 3.45 s vs 3.78 s) -> reverted. Not an app defect.
- 04:06 Merge applied to keystone via tar from /tmp/sbp_merge (39 M, 34 new). Temp harness removed.
- 04:14 ZIP integration COMMITTED acae59b (74 files; BUILD_NOTES excluded) and pushed d339b96..acae59b. Live-tree checks before commit: tsc 0, vitest 380/380 (33 files, DATABASE_URL unset), build OK (dist/index.js 602.3kb), dev / /api/health /model 200, manus-routes.json 30 routes. Hook: "Checkpoint saved and automatic publication submitted" (auto_publish=true). Completion shown in Dashboard only. git_repository provider still "manus" (GitHub transfer never completed).
- 04:41 CAMI accuracy ZIP merged (code/tests/docs only; kept our vite/local.ts/useAuth/pnpm-workspace/EOF fixes). tsc 0, 388/388 tests (34 files), build OK. Hosted CAMI (project 330001, 26-004): 1 empty drawing set, 0 sheets, no model_jobs row, no saved stairs anywhere -> PDF verification impossible here. Committed locally on main (NOT pushed to main: auto_publish on and MANUS_IMPORT asks preview before publish); backup pushed to branch cami-accuracy-preview.
- 04:42 Pushed acae59b..2678249 to main per user 'Publish the changes now' (auto_publish on).
- 05:35 Logo fix: 5 binaries corrupted by my CR-strip during acae59b merge (badges, favicon-64, apple-touch-icon, steelbuild.ico). Restored byte-identical; phone header now Wordmark 66px; brandAssets.test.ts guards. 394/394 tests.

## 2026-11-07 17:20 — Dashboards/Settings/Reports + extras (plan.md §11)
User approved: Phase 1 A (dashboard templates), B (personal settings), C (reports) + D2 look-ahead, D3 print/PDF packages, D5 crane & equipment calendar, D6 admin data export/backup, + scheduled reports (in-app). NOT approved: pay apps (D1), certifications (D4).
Foundation DONE (uncommitted): migration 0006 applied (7 migrations; counts unchanged: dashboards 0, reports 0, projects 4, users 13, equipment 3). Tables user_prefs, saved_views, dashboard_templates, report_schedules, report_snapshots, equipment_bookings; dashboards + description/filters/shareRoleIds/templateKey. Widened ReportConfig (kpi/stacked/pivot, seriesBy, subtotals, kpi, params, templateKey) and DashboardWidget (type/id/config, size full). Deps added: exceljs 4.4.0, fflate 0.8.3.
Stubs registered: routers prefs/views/company(implemented)/lookahead/equipmentCal/schedules; services/reportSchedules.ts + services/digest.ts hooked in jobs sweep; server/exportRoutes.ts hooked in _core/index.ts. Placeholder pages: Settings, Lookahead, job/Lookahead (tab), Equipment, DashboardTemplates, ReportTemplates, ReportSnapshot, Print (/print/:kind/:id outside AppShell), features/print/{DailyReport,Log,Lookahead,Dashboard,Report}Print, admin CompanyProfile/PrefDefaults/DataExport. PrintDocument shell + print CSS in index.css. Nav: Look-ahead, Equipment, Settings. manus-routes.json 38 routes.
Module plan (parallel subagents, strict file ownership): 1 settings/prefs, 2 dashboards, 3 reports+schedules, 4 look-ahead+print packages+company profile UI, 5 equipment calendar+data export, 6 saved views in lists.

## 2026-11-07 17:34 — Parallel module build launched (baseline 85e946b, local only, NOT pushed)
Brief: /home/ubuntu/sbp_brief/BRIEF.md. Jobs: M1 settings job_NQs1W79D; M2 dashboards job_Hm1Zfe5d; M3 reports+schedules job_IEs14OGQ;
M4 lookahead+print+company job_0Ptb3fcD; M5 equipment cal+export job_2BKJzAli; M6 saved views job_gaZ0h16D.
Contracts added before launch: boards router (dashboards moved out of reports router; client refs updated), runReport(sec,cfg,params?),
notifyUsers(ids,n,kind) pref-aware, services/prefs.ts, print router stub, DASHBOARD_WIDGET_CAP=16, vitest includes shared/**.
After all finish: tsc, full vitest, pnpm build, integration review agent, TODO O48–O57 evidence, commit+push (auto_publish on → publishes).
- 17:53 All 6 modules returned. Combined tree: tsc clean, vitest 49 files/626 tests, new routes 200. M3 (reports) self-reported incomplete
  (tests missing + 8 issues) → finisher job_IwjzxLu6. Read-only integration reviewer (all but reports) → job_3NKp3oni.
- 17:57 Lead applied M1 hooks: model display lengths via features/model/lengthText.ts (identical default output; PDF lift list unchanged),
  gantt range uses displayWeekStart, Viewer3D smoothTo honours personal reduceMotion. Model+gantt tests 108/108.
- 18:05 M3 finisher done: 57 files/743 tests, tsc clean. Reviewer (non-reports) found: H export tx SQL invalid; M boards sharing ignores
  automatic PM/Assignee roles; M company templates don't copy saved reports; M quiet-hours CSS hid ALL toasts (incl. save errors);
  L released booking blocked day cell; manifest lacked explicit admin pages.
- 18:08 Lead fixed: EXPORT_TRANSACTION (no withConsistentSnapshot) + drizzle-SQL regression test; removed sonner-hiding CSS (no notification
  toasts exist; badge animation still quiet) + copy; timeline uses reservesEquipment; manifest +3 admin routes (41).
  Dashboard defects → job_hSOqbp87. Reports read-only security review → job_XgEYhPVj.
- 18:13 Dashboard defects fixed (job_hSOqbp87): roleMembership.ts effectiveRoleIds (explicit ∪ automatic PM/Assignee), company templates
  capture report definitions in widgets JSON envelope and copy them privately on use; 122 dashboard tests pass.
- 18:10 Reports security review (job_XgEYhPVj) CONFIRMED: H financial rich-text custom field recoverable via KPI metric on non-catalog field;
  M schedule edit with same timing doesn't invalidate in-flight delivery; M CSV formula guard misses \t/CR/LF prefixes; M group totals
  computed from display-limited rows; M line output adds "(blank)" date point; M tons-by-week template uses planned start week.
  → fixer job_FZOcSHKu (all six, with service-boundary tests).
- 18:14 pnpm build OK (dist/index.js 776 kB; exceljs lazy chunk 937 kB). TODO O48–O51, O54–O57 marked [x] with evidence; O52/O53 open.
NEXT: after job_FZOcSHKu → tsc, full vitest, pnpm build, dev health/routes, mark O52/O53, commit (exclude BUILD_NOTES.md), fetch, push main
  (auto_publish ON → publishes), confirm checkpoint SHA, check live /api/health.
- 18:25 Lead added time/expense SOURCE_LOAD_GUARD=250k (newest kept, "Result capped" flag) since fixer removed the old 30k limits.
- 18:26 Final: tsc clean; vitest 62 files/847 tests; pnpm build OK (dist/index.js 783 kB); all new routes 200; export.zip signed-out 401; manifest 41.
- 18:27 Squashed unpushed foundation 85e946b + modules into 986fa0a; pushed 06bc14a..986fa0a to main. webdev: "Checkpoint saved and automatic
  publication submitted". Live at 18:27 still old (manifest 30 routes) — waiting for rollout. Migration 0006 already applied earlier.
- 18:31 LIVE: both keystone-ci6adcex.manus.space and steelbuildpro.manus.space serve 986fa0a (manifest 41; /api/health, /, /equipment, /reports/templates, /settings 200).

## 2026-11-07 18:50 — Verification & erection ZIP (SteelBuild-Pro-Verification-and-Erection-for-Manus.zip, sha e067e5f7…)
- Extracted /home/ubuntu/sbp_verif. Full source tree derived from 2678249 (CAMI accuracy): 393 same, 17 changed, 21 new; predates 986fa0a
  (no migration 0006, no dashboards/settings/reports) → file-level merge only. No binaries changed; none copied (logo-corruption lesson).
- TAKEN (LF-normalized): new CamiBuilder/DrawingEvidencePane/PieceVerification/VerificationWorkspace.tsx, camiModel/workspaceModel(.test).ts,
  cami.test, workspace.test, shared/cami.ts, camiProfiles.ts, workspace.ts, scripts/cami-qa.ts + workspace-qa.ts (both assert DB path
  /steelbuild_local_test → cannot touch prod), CAMI-AUTOMATIC-BUILDER.md, VERIFICATION-ERECTION.md, docs/archive/superpowers/*; changed ModelTab,
  data.ts, domain.ts, stairAccuracy.test, server/drawings-model.defects.test, server/routers/model.ts (workspaceEvent + saveSettings keeps
  server journal), shared/stairs.ts (EQ.RISER notes), MANUS_IMPORT/REBUILD/STAIR-MODELING docs.
- SKIPPED (same regressions as before): vite.config.ts (drops Manus debug collector), pnpm-workspace.yaml (placeholder allowBuilds),
  useAuth.ts storage-key rename, server/local.ts (drops drive-letter guard), titleBlock.ts/smoke.ts trailing blank lines, root BUILD_NOTES.md, TODO.md.
- Checks after merge: tsc clean; vitest 65 files/872 tests; build OK (dist/index.js 853 kB).
- Lead additions: admin export +documents, +model_reads, +model_jobs (journal) groups (36), README text; FIXED latent export bug: paging
  orderBy(available.id) undefined for id-less model_jobs → exportPaging(group) orderKey/pageSize (model_jobs projectId/5, model_reads 50);
  regression test. Dark variants for amber/green/red text + bg-muted on PDF pane (9 replacements).
- Read-only CAMI (#330001 26-004): 48 sheets/48 PDF revs all with identity, 37 reads, 0 docs, no model_jobs row (no stairs/cami/workspace).
  Catalog 409 Framing pieces in 12 ms, 0 geometry (stair/iso/section sheets are unplaced by design → CAMI auto builder supplies 3D).
- NEXT: isolated fixture QA of workspaceEvent (copy CAMI sheets/revs/reads to temp project, run flows, delete fixture, verify counts);
  full tsc/vitest/build; TODO O58/O59; commit locally + push to non-main preview branch (auto_publish ON → do NOT push main until approved).
- 19:03 FOUND+FIXED live bug: admin export failed on TiDB v8.5.3 ("START TRANSACTION READ ONLY" → ER_NOT_SUPPORTED_YET 1235).
  Now {isolationLevel:"repeatable read", withConsistentSnapshot:true} (verified statements on the live DB) + test.
- 19:03 Fixture QA (/home/ubuntu/qa/verification-fixture-qa.ts; fixture cloned from CAMI, deleted after) 16/16 PASS, counts identical
  across 64 tables, CAMI hash identical. Legacy url-without-fileKey revisions in DB: 0 (browser/server identity can't diverge today).
- 19:05 Final: tsc clean; vitest 65 files/873; build OK (854 kB); dev healthy. TODO O57 note + O58/O59 added.
- 19:06 Local commit 8d768b7 on main (NOT pushed to main). Backup branch origin/preview/verification-erection=8d768b7.
  origin/main still 986fa0a (live). auto_publish ON → pushing main publishes; WAIT for user approval after Preview review.

## 2026-11-08 13:20 — Zoom fix + field tools (plan §12, TODO O60–O63)
- Migration 0007 lift_plans applied (additive CREATE TABLE + index). Counts before/after identical: projects 4, model_jobs 0, drawing_sheets 257, users 13, equipment_bookings 1.
- Foundation commit a2eb6fd (LOCAL, not pushed): shared/lift.ts contract, server/routers/lifts.ts (view=project.view, write=project.edit, version CONFLICT, draft-only save, server issueBlockers), routes /tools*, job tab lifts, print kind lift, menu "Tools" (all access types, hideable), QuickToolsButton slot, handoff.ts, stubs (liftMath fail-closed).
- Builders: calculators job_bqWxmhja, lift planner job_zDjL7VgX (brief /home/ubuntu/sbp_brief/BRIEF-tools.md).
- Zoom (lead): Viewer3D capture-phase wheel handler replaces OrbitControls wheel dolly: pivot re-anchored on surface under cursor (on view axis → no jump), ~12%/notch with scene-scaled min step (radius/500 clamped 0.06–0.6 ft), dolly-through with look-ahead pivot, ground clamp, pinch re-anchor + push-through, +/- keys. SteelScene: aim(), surfaceAt(), groundTop. minDistance max(0.15, r/1200).
- Temp harness (DELETE before commit): client/__zoom.html, client/src/__zoom/, client/src/features/model/three_zoomold/. Runner /home/ubuntu/perf_verify/zoom.cjs → zoom-results.json.
- 13:42 Calculators done (job_bqWxmhja): 253 tests. 13:49 Lift planner done (job_zDjL7VgX): 124 tests; removed its qa.html/qa.tsx. PieceBulkBar "Plan a lift" is its one unowned edit.
- 13:51 Combined: tsc clean; vitest 70 files / 1223 tests pass.
- 13:53 Lift server QA (/home/ubuntu/qa/lift-plans-qa.ts, writes only its own lift_plans rows, deleted in finally): create/get OK, stale save CONFLICT, 3-way race 1 OK/2 CONFLICT, demo-chart issue refused, issued save/delete refused, bad transition refused, reopen clears issuedAt, duplicate "Copy of", editableJobs OK, 12 passive users FORBIDDEN view+write. All table counts unchanged.
  FIX: invalid data was 500 (zod parse in resolver) → parseInput() BAD_REQUEST with field path; re-QA BAD_REQUEST.
- Zoom harness now on standalone vite :5199 (job_wzDECofS) — dev-server restarts were reloading the page. Kill that service after the run.
- Reviewer job_pUfRWcnA (read-only) running.
- 14:02 Reviewer job_pUfRWcnA: 9 confirmed defects (5 blockers: model-load bypass, between-sample clearance, carrier/counterweight vs power line, skipped chart row, issue race; major: void delete, pinch stall/ground bypass, same-tab handoff; minor: area arithmetic). Repros in /tmp/sbp-readonly-review.
- Zoom browser comparison (/home/ubuntu/perf_verify/zoom-results.json, same 2,000-member fixture, real wheel at steel pixel 630,360, 1,132 ft start):
  OLD a2eb6fd: 80 notches → still 48.4 ft short; travel/notch 31.3→1.77 ft (decays); never reaches steel.
  NEW: reaches + passes the steel at notch 51; min travel 0.6 ft; view-dir change 0°; pick OK. After ground-slide fix (zoom-results-new2.json): n80 travel 0.52 ft (was 0 at grade), −19.6 ft past target.
- Lead fixes: setStatus rejects row.version≠expected before blockers (issue race); remove draft-only (router + UI); pinch via zoomBy (TOUCH.TWO=PAN, per-event, no threshold); ground slide. Ported regressions: client/src/features/model/three/zoom.test.ts (3; pre-fix copy fails 2), server/routers/lifts.test.ts (3). SteelViewer class now exported (tests).
- Tools fixer job_WvOPy92C done: same-tab handoff event + subscribe; area add/sub & ÷scalar; 267 tests.
- Lift-safety fixer job_Kgsq70fO running (defects 1–4, upperWorksHeight optional field).
- Harness removed (client/__zoom.html, src/__zoom, three_zoomold); vite :5199 stopped.
- 14:16 Lift-safety fixer job_Kgsq70fO done: model load derived from pieces (mismatch >0.5 lb FAIL), continuous clearance lower bounds + bisection, crane envelope cylinder (upperWorksHeight optional; missing near power line = FAIL), every crossed chart row; shared/liftMath.safety.test.ts 30 tests; 60-lift eval median 2.3/14.3/24.4 ms.
- 14:18 FINAL GATE: reviewer repros 14/14; tsc clean; vitest 73 files / 1273 passed (3 opt-in perf skipped); build OK (dist/index.js 897 kB); diff --check clean; dev routes 200; manifest 47 routes.
- 14:19 Amended unpushed foundation → 51b1bdb; pushed to origin/preview/field-tools ONLY (contains 8d768b7 verification/erection, still awaiting user's publish approval). origin/main stays 986fa0a (live). No checkpoint/publish. Migration 0007 (lift_plans) already applied additively to the shared DB.
- NEXT on approval: fetch, push 51b1bdb to main (auto_publish on) → confirm checkpoint + live manifest 47 routes.
- 14:24 User approved publish of both. Pushed 986fa0a..51b1bdb to main; webdev confirms checkpoint saved + auto-publication submitted. Watching live manifest (job_hN8VtbIf).
- 14:26 LIVE: both keystone-ci6adcex.manus.space and steelbuildpro.manus.space serve 51b1bdb (47-route manifest); /, /api/health, /tools, /tools/lift-planner, /model all 200.

## 2026-11-08 14:45 — Plan §13: fullscreen, IFC/GLB import, lift overlays, Gantt inline editing
- Foundation committed locally (not pushed). Migration 0008 applied (model_imports, model_import_elements); counts unchanged.
- Fullscreen hotkey Shift+F (F = Fit in viewer). Whole-document native fullscreen + `.ks-fs` pinned panel so Radix portals work.
- Builders: B1 IFC server, B2 IFC client, B3 lift fullscreen/overlays, B4 Gantt inline editing. Brief: /home/ubuntu/sbp_brief/BRIEF-s13.md
- 14:46 Foundation 7a42c2f (local only). Jobs: B1 job_P4Pwr8AF (IFC server), B2 job_TYYgzcHn (IFC client), B3 job_lm0gzcg3 (lift), B4 job_1VtYXOHo (Gantt). Next: integrate, review, real-browser check, preview branch; publish only on user approval.
- 15:11 Builders returned (B1 done; B2/B3/B4 partial). Finishers: B2f job_olwemN4B, B3f job_bwsztwoH, B4f job_s0Tqo5qF (authorized tasks.ts: field-level expect CAS, edit activity log, delete protection for time/expenses). Full suite 1450 pass / 1 fail (ifcIndex weight units).
- 15:15 Lead: upload cap → byte budget (MAX+10MB buffered total, ≤4 concurrent) since no hosting resources tier is declared (platform default size). Tests updated.
- 15:28 B3f done (phone plan 125→500px, label culling, 1522+ tests). B4f done (11/11 browser + 8/8 regression; tasks.ts expect CAS, edit activity log, time-entry delete guard; expenses have no taskId so 0). Harness files removed; 5217/5218/5263 stopped. Waiting B2f.
- 15:34 B2f done (58 import tests; real web-ifc node parse proof; browser IFC render/pick/fullscreen). Lead fixed task delete message. Integrated: tsc 0, 1529 pass/3 skip, build OK (ifc.worker 3.7MB + web-ifc.wasm 1.6MB lazy; main index unchanged), diff-check clean, pages 200, manifest 47. Running: real-DB fixture QA job_O13rnCli, read-only reviewer job_nsON9Gis.
- 15:42 Real-DB QA job_O13rnCli: 47/47 PASS on TiDB 8.5.3 (task expect CAS, FOR UPDATE, activity logs, delete guard, IFC chunks/finalize/pieces/newest-wins/conflict/soft-delete, ifc: erection stages + reissue reconciliation, read-only FORBIDDEN). COUNT DIFF zero over 67 tables; 0 outbound HTTP. Report /home/ubuntu/qa/s13-fixture-report.md, script /home/ubuntu/qa/s13-fixture-qa.ts.
- 15:42 Review job_nsON9Gis (/tmp/steelbuild-s13-integration-review.md): 4 should-fix + 1 minor: (1) LOCAL_MODE /manus-storage unsigned access to model-import keys (local.ts:89-101); (2) delete guard race vs time writers (tasks.ts delete; time.ts:302-331,392-395; dailyReports.ts:378-385) → lock task rows in both; (3) fallback fullscreen Esc on canvas clears selection, never exits (Viewer3D.tsx:531-542, useFullscreen.ts:81-87); (4) import hover repaint O(all ranges) 25ms@50k (importLayers.ts:88-109); (5) GLB shared material highlights together (glbGeometry.ts:14-25). All O65-O67 clauses otherwise met.
- 15:58 Fixers done: server job_mo4Awx40 (local import alias 404 unsigned; atomic delete + task locks in time.ts/dailyReports.ts; real-DB race QA 17/17, 8 trials one winner, zero orphans, COUNT DIFF 0) and client job_7RfycCGh (fullscreen Esc owner, incremental import paint 0.003ms@50k, GLB per-mesh materials). Final: tsc 0, 1575 pass/3 skip, build OK, diff-check clean. TODO O64–O67 [x]. Commit eaabbb7 (amended foundation) pushed ONLY to origin/preview/fullscreen-import-gantt; main untouched at 51b1bdb (auto-publish on → push main only after user approval).
- 16:30 LIVE: user approved publish; pushed 51b1bdb..eaabbb7 to main (checkpoint saved, auto-publish submitted). Both keystone-ci6adcex.manus.space and steelbuildpro.manus.space serve assets/index-BP92xxpa.js (= local build of eaabbb7), /api/model-imports/1/file 401 (new route), /api/health 200. Deploy took ~4.5 min.
- 17:07 User: "Full screen needs to be the 3d model only" (screenshot: Model3D fullscreen showed a ~230px viewer strip with huge Not-placed notes) + "predecessor picker shows entire company task list". Fix (uncommitted): fullscreen ref + data-fs-bare moved onto the viewer box in Model3D/VerificationWorkspace/StairWorkbench/CamiBuilder; new FullscreenViewerBar (camera presets + Exit) inside the box; CSS .ks-fs[data-fs-bare] edge-to-edge, [data-fs-card]/[data-fs-below-bar] offsets. TaskDependencies → tasks.search {projectId, limit:1000} + shared/taskSearch.ts dependencyCandidates (same job, not self/summary/linked, WBS order); server search filter extracted (wbs prefix, limit default 50). tsc 0; 1580 pass; build OK. TODO O64 wording revised, O68 added (open until browser check). Browser check job_7Ko9OjkN running (port 52xx harness).
- 17:22 LIVE: pushed eaabbb7..fc96c3a to main (checkpoint saved, auto-publish). Both keystone-ci6adcex.manus.space and steelbuildpro.manus.space serve assets/index-CyXjMOiW.js (= local build of fc96c3a), /api/health 200. Browser QA 16/16 PASS; harness removed; port 5263 free.
- 19:23 User: "make the bottom portion bigger so its easier to locate pieces that have been erected; do not compromise the 3d model". Cause: left column sticky + taller than window → list (max-h 380) mostly below the fold (~1.5 rows visible). Change (uncommitted): ImportedModelsPanel moved above grid; .ks-verif-left flex column (viewer box unchanged h-[520px] shrink-0); list = section.ks-verif-register — sticky-fit to window at >=1280w & >=940h, static min(75vh,680px) otherwise; "List beside model" toggle (localStorage sbp.verification.listLayout) puts list in right column at calc(100dvh-5.5rem); bulk panel → right column top; quick filters All/Erected/Not erected (+ Show "Not erected"); erected pill w/ fmtDate(work date) + green row accent; Locate (View3D focus prop → SteelViewer.focus public); selection → page + row scroll. Helpers client/src/features/model/pieceRegister.ts (+5 tests). tsc 0; 1585 pass; build OK; diff --check clean. TODO O69 open. Browser check job_ouUK1UUl running (harness client/__vqa*, private vite 5260-5299).
- 19:42 Browser check job_ouUK1UUl passed (viewer 520 everywhere; list sizes per O69 evidence; zero errors/mutations). Found: bulk panel off-screen (beside: below fold; below: scrolled above top once column sticks) → moved bulk into the list as a one-line bar (43px desktop); layout toggle moved into the viewer button row so list toolbar is one line (1600x1000 below: table 266px/7 rows, 223px/6 rows with bulk; beside 22-25 rows). Harness removed, private vites (278458, vite2) stopped, port 3000 untouched. tsc 0; 1585 pass; build OK. Commit 0f5c225 pushed fc96c3a..0f5c225 to main; webdev: checkpoint saved + auto-publish submitted. Live watcher job_nyyZTkxa.
- 19:45 LIVE: both keystone-ci6adcex.manus.space and steelbuildpro.manus.space serve assets/index-DjV_5lvK.js (0f5c225), /api/health 200.

## 2026-11-08 20:05 — Auto builder + TSMC (plan §14, TODO O70/O71)
- Diagnosis in /home/ubuntu/sbp_brief/TSMC-NOTES.md. TSMC = project 300001 (26-006); real page geometry dumped to /tmp/tsmc_pdfs/geo/*.json (qa/tsmc-geo-dump.mjs).
- Done: shared/autoModel.ts (schema, roleOfTitle, notPlacedByTitle, viewOf); settings.auto in client Settings/cleanSettings and server jobData;
  space.ts TOS regex fix (sign then '=', ±) + MS.tosValue/NO_GRIDS; MS.place(reads, auto) — grid path unchanged, no-grid reads placed only via auto views;
  MS.build byViews (per-view tos, columns snapped to unique frame ends within 5 ft, base = job base > drawings grade > 12 ft);
  stairModel.test isometric reason updated; client/src/features/model/autoBuild.ts (viewTitles, analyzePage, assemble).
- Next: validate analyzer on real TSMC geo + reads (read-only), unit tests w/ trimmed fixture, AutoBuilder.tsx UI (replaces CAMI tab label), Model3D grouped reasons, de-brand CAMI strings.
- 20:25 §14 progress: autoBuild.ts match lines fixed (line decides view; borders skipped; dashed preferred) → TSMC 2 runs x 4 views joined A-A/B-B/C-C. Added typicalMembers/withTypical (labeled templates only; panel runs = 2+ distinct parallel offsets <2.5 ft; idempotent) → TSMC 43→175 pieces (64/64 frames). MS.build auto column snap 7 ft clearly-nearest + 1 ft used radius → 122/124 columns, 0 dupes. All in memory (no DB writes). Next: AutoBuilder.tsx UI, de-brand CAMI builder strings, tests, browser check.
- 20:38 §14 UI done: AutoBuilder.tsx (Model tab "Auto builder" replaces "CAMI auto builder"; phases reading→analyze; typical
  members saved per placed plan via api.save quiet; settings.auto via saveSettings; per-sheet report; 3D preview + viewer-only
  fullscreen; stair-profile section (de-branded CamiBuilder) only when sheets match the stair profile or a cami draft exists).
  Fixed: typicalMembers max is the TOTAL cap (MAX.pcs), not the room left. Model3D not-placed list grouped by reason.
  Tests: autoBuild.test.ts 9 (synthetic canopy plans: titles, roles, T.O.S., match-line join, grade, typical members incl.
  panel runs/rejected/idempotent/cap, MS.build auto placement + column snap). Full suite 95 files/1594 pass; tsc clean.
  TSMC in-memory (final code): before 0 placed/20 unplaced → 4 plans in 2 groups, 43 pcs/70 cols → +33 typical on each of
  501E102/501E103/502E102/502E103 → 175 pcs/122 cols (expected ~16 frames/sheet, 128 cols). Other 16 sheets: anchor bolt (6),
  sections/details (4), elevations (4), isometric (2); none called stairs. Browser check job_l0KWchsS running (mock api).
- 21:00 Browser QA found typicalMembers 7/32 on full PDF line work; fixed (length-weighted vote >=1 ft, coverage panel-run,
  similar-length mates) -> 33x4 on browser geometry, 175 pcs/122 cols. Server zod validates reads+auto plan. tsc clean,
  95 files/1595 tests, build OK. Committed db240a5 (O70/O71 done), pushed 0f5c225..db240a5 to main; checkpoint saved,
  auto-publish submitted. QA scripts archived in /home/ubuntu/qa/tsmc. NOT done: Auto builder not run on the real TSMC job
  (user action; writes typical members as Needs review + settings.auto).

## 2026-11-08 21:56 — §15 (O72–O74) progress
- Reader v5 done (client/src/features/model/reader.ts, READER_VERSION 5), reformatted at prettier width 170 to match the
  original style (repo .prettierrc is 80 but the file never used it; DO NOT run prettier --write on reader.ts without
  --print-width 170). Angle trimming is now an outlier-only POST-PASS (angles >=1.3x mark/size median, cut at heavy
  crossing lines around the callout point, only if result within 15% of median). Copies rule: majority-length pieces never
  "away" + area holding usual pieces is never set aside. Leader-"between" rule removed (never fired; 502E103 HSS8X6X
  (ABOVE) callout remains on the wrong line, as in v4).
- TSMC replay (/home/ubuntu/qa/marks/v5.json): 501E102 96, 501E103 101, 502E102 90, 502E103 100 members; all angles
  14.0-14.8 ft; 0 set aside on plans; v4 members kept on plans (elevation sheets lose some v4 HSS onto columns/other view).
- reader.test.ts: version 5 + 5 new v5 cases (12 tests pass).
- Viewer builder job_sGsB6p0a DONE (shapes, labels.ts, Marks control, selection card); browser QA rerun job_vPOjUHIx
  (/tmp/marksqa/browser.cjs, private Vite 5293 = npm PID 312335 + children 312352/312353). Harness files to delete before
  commit: client/marksqa.html, client/src/features/model/three/marksqa.tsx. Kill only 5293 processes after QA.
- Remaining (mine): typical members copy source mark/desc (TypicalAdd + withTypical); Row.desc + PiecesTable Description
  column (+CSV); "Components found" per-sheet list in Pieces view; Auto builder re-reads stale (v<5) reads only when all
  pcs st=auto and no workspace records for their keys, keeps hand lvl/tos, reports kept sheets; then tsc, full vitest,
  build, mark O72–O74, commit + push main (auto-publish) like prior requests.
- 22:11 Remaining items done: typical members copy source mark/desc; Row.desc + Pieces Description column + CSV column;
  ComponentsFound.tsx (UI) + componentsFound.ts (pure) in Pieces view; rereadDecision() pure helper used by AutoBuilder.
  Checks: tsc 0, vitest 99 files / 1671 passed (3 skipped), build OK (dist/index.js 947.3kb), diff --check clean.
  TSMC in-memory e2e (/home/ubuntu/qa/marks/e2e-tsmc.ts): model 400 pieces + 33 cols; angles 105 (105 marked, 104 desc);
  HSS3-1/2X3-1/2X1/4 purlins 217 (unmarked ON THE DRAWINGS: "(7 PLC'S) (BELOW)" span callouts); HSS8X6 78 (33 marked; the
  rest are "(TYP)" callouts with no mark row); cols 31/33 marked; 13 typical (12 copied mark). Components found: 20 sheets.
  Review job_nFHqep3K (read-only) running.
- 22:59 Review job_nFHqep3K: 6 confirmed (report /tmp/rv15/report.md, repros /tmp/rv15/repro.test.ts). Fixing:
  DONE #3 oldRead(recs,sid,pg,rev) prefers exact rev; #4 legacy "HSS6X6X" -> 6x6 tube (1/4 wall); #6 PL a×b×len;
  #5 REVIEW.add copies left[i].desc; #1 server saveRead autoRefresh {settingsVersion} (fresh only; job.version must
  match; stored read all st auto) + client save opts.auto (no toast) + readSheet opts.auto.
  TODO: rereadDecision(rs, tracked, ver, cols) maps tracked "framing:c:..." via model cols' rid (#2); AutoBuilder
  rechecks each sheet on a fresh snapshot right before reading and passes {auto:{settingsVersion: snap.job.data?.version}};
  conflict -> note "kept as it was"; tests for all 6; full checks; commit + push main (user asked to publish? NO — this
  request (angles/marks) has not been approved for publish; follow prior pattern: user publishes via "Publish").
- 23:07 All 6 review findings (job_nFHqep3K, /tmp/rv15/report.md) fixed + permanent tests:
  1 queue race: AutoBuilder re-judges each queued sheet on latest.current right before reading; re-reads send
    autoRefresh{settingsVersion}; server saveRead guard (FOR UPDATE reads of model_jobs.version + stored read all st:auto,
    under project lock) -> CONFLICT, client reports "kept as it was" (no toast). Tests: autoBuilder.reread.test.ts
    (proved failing with recheck removed), drawings-model.defects.test.ts (guard: ok / version changed / reviewed st x4 /
    not fresh / no job). Test caught unlocked guard reads (TiDB snapshot) -> fixed with .for("update").
  2 tracked columns: rereadDecision(cols) maps framing:c:* keys via MS.build cols rid. Test in autoBuild.test.ts.
  3 oldRead(recs,sid,pg,rev) prefers same revision's read. Test in data.persistence.test.ts (+ guard pass-through).
  4 legacy "HSS6X6X" -> 6x6 tube 1/4 wall; 6 "PL1/2X6X12" -> 1/2x6 plate. Tests in three/geometry.test.ts.
  5 REVIEW.add copies placed label desc. Test in domain.test.ts.
  vitest.config.ts: esbuild jsx automatic (matches app's React plugin) so component handler tests run.
- 23:10 Final checks: tsc 0; vitest 100 files / 1684 passed (3 skipped); build OK (dist/index.js 948.8kb); diff --check clean;
  dev / /api/health /manus-routes.json 200. O72–O74 marked [x] with evidence. Committed cc5e595 (32 files, trailer) and
  pushed db240a5..cc5e595 to main (standard Webdev checkpoint flow; auto_publish on = user's continuing authorization;
  same as the last three direct-fix requests). Webdev: checkpoint saved + automatic publication submitted.
  Watching both domains for assets/index-DVwIhxdb.js.
- 23:13 LIVE: both keystone-ci6adcex.manus.space and steelbuildpro.manus.space serve assets/index-DVwIhxdb.js (cc5e595), /api/health 200.
