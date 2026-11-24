# SteelBuild Pro — Implementation Plan

> Renamed from **Keystone PPM** to **SteelBuild Pro** on 2026-11-06 (display name, logo mark, webhook/API headers `X-SteelBuild-*`). Internal code names (`ks-` classes, `components/ks`) and the project folder are unchanged.


Working name: **SteelBuild Pro** (original name and design; no Celoxis code, branding, UI assets, or doc text). Functionality is rebuilt from the concepts in the teardown.

## 1. Scope

A single-company PPM/PSA web app. One deployment = one organization, with workspaces inside it. Delivered in three phases inside this project; each phase is usable on its own.

**Phase 1 — Plan & Track (core)**
- Org, workspaces, users (access types: Full, Team Member, Timesheet-only, App-only, Passive), supervisor, job role, cost/bill rate, work calendar.
- Security roles = sets of privileges (Granted/Denied), assigned per workspace and per project, plus auto-roles (Project Manager, Assignee). Deny-wins evaluation; admin short-circuit; "View Project" prerequisite.
- Clients. Projects: state (Draft, Active, On Hold, Completed, Cancelled), type, managers, clients, workspace, budget, deadline, start.
- Tasks: WBS tree (parent/child, WBS codes), milestones, predecessors (FS/SS/FF/SF + lag days, cross-project allowed), constraints (ASAP, SNET, FNLT, MSO, MFO), effort hours, duration days, manual vs auto scheduling, % complete, checklist items, multiple assignments with allocation %.
- Scheduling engine (server, TypeScript): topological pass → dependency type + lag → effort/duration burned against the work calendar (weekends + holidays) → constraints → summary rollups. Runs on every task/dependency change; cycle detection rejects bad links.
- Projection/RAG engine: projected finish from rate of progress; projected cost = actual ÷ % complete. Schedule statuses: Delayed, At Risk, On Track, Blocked, Future, Done, Not Active. Cost statuses: Overbudget, At Risk, On Track, Not Active. "Reforecast" button per project + bulk.
- Baselines (snapshot of project + tasks), EVA: PV, EV, AC, CPI, SPI, SV, CV.
- Views: Project list (portfolio grid), Project page (Overview, Gantt, Kanban, Tasks, Baselines), custom-built Gantt (SVG timeline, drag to move/resize, dependency arrows, critical path highlight, baseline ghost bars, today line, zoom day/week/month), Kanban (columns = status, swimlanes = priority, drag-drop).
- Critical path (total float = 0) computed by forward/backward pass.
- Portfolio dashboard: RAG counts, budget vs actual, upcoming milestones, delayed tasks, workload heat.

**Phase 2 — Resources, Time, Money, Workflows**
- Resource workload: per-user daily/weekly allocated hours vs capacity from calendar; overload flags; by job role; unassigned role demand.
- Weekly timesheet: time codes, entries against tasks or workflow items; states Saved → Submitted → Approved/Rejected → Invoiced; multi-level approval (all approvers must approve); month lock.
- Expenses: line items, expense codes, billable/costable, approval and invoiced states.
- Project accounting: labor cost (hours × cost rate), billing (hours × bill rate or time-code rate), expenses → actual cost, revenue, margin.
- Workflow Apps engine: definitions (states with start/end, transitions with from→to, assign-to role prompt, user-allowed flag), state managers, SLA timeout policies per state × priority (auto-transition or mark Delayed), requestor, due date, priority, followers, time logging toggle. Presets: Risk, Issue, Change Request (+ optional steel pack, see §7).
- Project request intake: request form (workflow app with scoring fields), ranking by weighted KPI score, "Convert to Project".

**Phase 3 — Customize, Report, Integrate, Collaborate**
- Custom fields: text, rich text, number, decimal, currency, date, single/multi-select, formula; attach to projects/tasks/users/clients/app items; per project type; financial-privilege flag; rollups (sum/avg/min/max) up the WBS; colors for select/formula values. Formulas use a safe in-house expression parser (no `eval`): arithmetic, comparisons, `and/or/not`, ternary, `me.field`, helpers (round, roundTo, ceil, floor, abs, formatCurrency, formatDate, Date.now/before/after/workingHoursBetween, String.contains). Values are **computed on write and stored**, so they can be filtered and sorted.
- Report builder: entity type (projects, tasks, time entries, expenses, app items, users) → columns, filters (incl. relative dates: Today, This Week, Next Month…), group-by, sort → output Table / Bar / Line (cumulative sum for S-curves) / Pie. Save, share, star. Dashboards: up to 10 report widgets, resizable grid. Query cap 15,000 rows.
- Collaboration: comments with @mentions, followers, notifications center, activity stream, file attachments with versions (project storage).
- REST API v2: `/api/v2/{entity}` (projects, tasks, timeEntries, expenses, apps, users), bearer tokens (≤5 per user, hashed at rest), envelope `{data,totalRecords,nextPage}`, JSON `filter` with `^prefix` and relative dates, `fields`, `sort=a,b/desc`, 250/page, 600 calls/hr/token with `X-SteelBuild-Api-Usage` header, `?notifications=false`.
- Webhooks: endpoint + secret + events (add/update/delete per entity), HMAC-SHA256 over `timestamp.body`, headers `X-SteelBuild-Timestamp`, `X-SteelBuild-Signature`, `X-SteelBuild-Delivery-Id`, delivery log with retry.

**Out of scope for this build:** AI assistant/MCP server, MS Project import/export, email-in task creation, SSO/LDAP, client portal login, mobile native app, PDF export, Jira/QuickBooks integrations. Each can be a later phase.

## 2. Architecture

- **Stack (from the starter):** React 19 + Tailwind 4 + shadcn/Radix UI, wouter routing, tRPC + React Query, Express server, Drizzle ORM on the managed **MySQL** database, Manus OAuth login. Recharts for charts. No paid UI libraries (the Gantt is custom-built — no Bryntum license needed).
- **Serving:** single container (Express serves API + built SPA). Existing `Dockerfile` and `/api/health` reused.
- **Server modules are pure TypeScript and unit-tested with Vitest**: scheduler, critical path, projection/RAG, EVA, permission evaluator, workflow state machine/SLA, formula parser, filter parser, HMAC signer.
- **Background work:** an in-process interval (every 5 min) sweeps workflow SLA expiries and webhook retries; projections recompute on change and on "Reforecast". A daily reforecast can be wired to platform scheduled work after publishing.
- **Auth/tenancy:** Manus login. First user to sign in (project owner) becomes Admin of the organization. Later sign-ins create a user with access type Team Member and no roles until an admin assigns them. Admins can also pre-create users (including Passive users with no login) and link them by email on first sign-in.
- **Permissions** are enforced server-side in every tRPC procedure and REST handler via one `can(user, privilege, target)` function.
- **Data note:** dev and published share one database. Demo seed data is created only through an explicit "Load demo data" admin action, never automatically.

## 3. Data Model (MySQL via Drizzle)

Core: `orgs`, `workspaces`, `users` (extends starter: accessType, supervisorId, jobRoleId, costRate, billRate, calendarId, isActive), `job_roles`, `work_calendars`, `calendar_exceptions`, `clients`.
Security: `privileges` (static catalog in code), `security_roles`, `role_privileges` (privilege, effect GRANT/DENY), `role_assignments` (userId, roleId, scope workspace|project, scopeId).
Projects: `projects`, `project_clients`, `project_managers`, `project_types`, `tasks` (projectId, parentId, wbs, sortOrder, name, type task|milestone|summary, schedulingMode, constraintType, constraintDate, plannedStart, plannedFinish, durationDays, effortHours, percentComplete, actualStart, actualFinish, budget, priority, status, projectedFinish, projectedCost, scheduleHealth, costHealth, totalFloat, isCritical), `task_dependencies` (predecessorId, successorId, type, lagDays), `task_assignments` (taskId, userId?, jobRoleId?, allocationPct), `task_checklist_items`, `baselines`, `baseline_tasks`.
Time & money: `time_codes`, `time_entries`, `time_approvals`, `expense_codes`, `expenses`, `expense_lines`.
Workflow: `wf_definitions`, `wf_states`, `wf_transitions`, `wf_sla_policies`, `wf_items`, `wf_events`.
Customization: `custom_field_defs`, `custom_field_attachments`, `custom_field_values` (entityType, entityId, fieldId, value JSON, numericValue for sort/filter).
Reporting: `reports`, `dashboards`, `dashboard_widgets`, `project_snapshots` (daily rollups for trend charts).
Collaboration: `comments`, `followers`, `notifications`, `activities`, `documents`, `document_versions`.
Integration: `api_tokens` (hash, last4, usage window), `webhooks`, `webhook_deliveries`.

## 4. Frontend Routes

`/` portfolio dashboard · `/projects` · `/projects/:id` (tabs: overview, gantt, board, tasks, baselines, financials, apps, files, activity) · `/my-work` · `/resources` · `/timesheet` · `/approvals` · `/expenses` · `/apps/:appKey` · `/apps/:appKey/:itemId` · `/requests` · `/reports` · `/reports/:id` · `/dashboards/:id` · `/admin/*` (users, workspaces, roles, job roles, calendars, clients, time & expense codes, custom fields, workflow apps, API tokens, webhooks, demo data) · `/api-docs`.

## 5. Project Structure

```
client/src/
  pages/            route screens (Portfolio, Projects, ProjectDetail, Timesheet, Admin/…)
  features/
    gantt/          custom Gantt: timeline scale, bars, dependency arrows, drag logic
    kanban/         board, columns, swimlanes
    tasks/          task drawer (slide-over), WBS grid, checklist
    resources/      workload heatmap
    workflow/       app item list/drawer, workflow designer
    reports/        report builder, chart renderer, dashboard grid
    customFields/   field renderers/editors
  components/       layout shell (left rail, title-block header, drawer), shared UI
server/
  routers/          tRPC routers per domain (projects, tasks, time, expenses, workflow, reports, admin, …)
  engine/           scheduler.ts, criticalPath.ts, projection.ts, eva.ts, calendar.ts
  security/         privileges.ts (catalog), can.ts (evaluator)
  workflow/         stateMachine.ts, sla.ts
  formula/          tokenizer.ts, parser.ts, evaluate.ts
  reports/          queryBuilder.ts, filters.ts (relative dates)
  api/              REST v2 router (Express), tokens, rate limit
  webhooks/         signer.ts, dispatcher.ts
  jobs/             interval sweeps
  db/               query helpers per domain
drizzle/            schema.ts, migrations
```

## 6. Design

Candidate styles:
1. Drafting-table blueprint — off-white paper, cyan linework, drawing title blocks (p=0.07)
2. Industrial control room — graphite chrome, bone canvas, signal orange, dense tabular data (p=0.06)
3. Nordic ledger — warm paper, ink-black serif headings, quiet accounting feel (p=0.04)

**Chosen: 2 — Industrial control room.**

- **Design Movement:** Swiss/International typographic style applied to an industrial control panel.
- **Core Principles:** data density over decoration; status is color, everything else is neutral; every number is aligned and tabular; one click to the detail drawer, never a dead-end modal.
- **Color Philosophy:** graphite (#1B1F23) chrome and bone (#F4F2EE) canvas keep the eye calm; color is reserved for meaning — signal green/amber/red for health, and one brand orange for actions and focus.
- **Layout Paradigm:** fixed graphite left rail (modules) + contextual secondary column (project tree / filters) + wide work canvas + right slide-over drawer for any record. Gantt is a split pane (WBS grid | timeline).
- **Signature Elements:** drawing-style "title block" page headers (project code, state, PM, health cells in a ruled box); diagonal hazard-stripe fill for Delayed/Overbudget cells and bars; tick-mark rulers on timelines.
- **Interaction Philosophy:** keyboard-friendly, inline edit in grids, optimistic updates, drawer stacks instead of page jumps.
- **Animation:** 120–180 ms ease-out for drawer slide and row expand; bars snap to day grid on drag; no decorative motion; respect reduced-motion.
- **Typography System:** IBM Plex Sans (UI, 13–14 px base, 600 for headers), IBM Plex Mono (IDs, WBS codes, dates, numbers, tabular-nums); uppercase 11 px tracked labels for title-block cells.
- **Brand Essence:** SteelBuild Pro — the PPM that holds the portfolio together for PMOs that run on schedules and money. Precise, sturdy, candid.
- **Brand Voice:** short, declarative, operational. "3 tasks slipped past baseline." / "Reforecast complete — finish moved 4 days."
- **Wordmark & Logo:** an orange I-beam (W-shape) section over a thin rule; wordmark "STEELBUILD PRO" in IBM Plex Mono semibold with "PRO" in brand orange on dark grounds and deeper orange (#C2410C) on light grounds for legible contrast. (Originally a trapezoid keystone glyph; replaced with the rename to SteelBuild Pro.)
- **Signature Brand Color:** Signal Orange #E8590C.

## 7. Decisions (approved)

1. **Phasing:** build all three phases in this session, in order.
2. **Steel-specific:** the app is configured for a **steel erector, fabrication by others**. The generic engines stay, but every default, preset, field, and dashboard is erector-first (§8).
3. **Name:** SteelBuild Pro.

## 8. Steel Erector Pack (default configuration)

**Jobs (projects)** carry: job number, contract type (Lump Sum / Unit Price / T&M), contract value, cost budget, total tons, total pieces, retainage %, contract notice requirement (hours, default 72), site address, progress method (Duration / Effort / **Tonnage** (default) / Pieces).

**Companies** replace generic clients, typed: GC, Fabricator, Detailer, EOR, Architect, Owner, Crane Rental, Supplier, Other — with contacts. Each job links companies by role (GC, Fabricator, Detailer, EOR, Architect, Owner).

**Erection sequences** are a task kind with grid/level location, planned tons and pieces. Erected tons/pieces roll up from approved daily reports and drive % complete under the Tonnage/Pieces method. Projection uses the tons-per-workday rate.

**Fabricator delivery tracking:** loads per sequence with fabricator, need-on-site date (defaults to sequence start minus 2 work days), promised, shipped and received dates, tons, pieces, ticket #, status (Scheduled, Shipped, Received, Received Short, Damaged). Promised/received later than need date = at-risk flag on the sequence and one-click "Create Delay Notice" pre-filled with Fabricator as responsible party.

**Daily field reports:** date, foreman, weather, crew lines (person, craft, ST/OT hours, task), equipment lines (operating/standby hours), progress lines (sequence, tons, pieces), work performed, safety, delays. Submit, then PM approves. Approval posts crew hours as time entries (labor cost), equipment hours as equipment cost, and progress to sequences.

**Equipment:** cranes, lifts, welders, forklifts — owned/rented, vendor, hourly and standby rates.

**Workflow log presets (all numbered per job):**

* **RFI** — To, Subject, Reference (sheet/detail/spec), Required Response Date, Question, Proposed Solution, Schedule Impact (sequence/area, days at risk), Cost Impact (Y/N). States: Draft, Submitted, Answered, Closed, Void. SLA: Submitted goes Delayed after the required response date.
* **Submittal** — Spec section, Type (Erection Drawings, Means & Methods, Erection Plan, Crane Lift Plan, Welding Procedures, Certifications, Safety Plan), Revision. States: Preparing, Submitted, Approved, Approved as Noted, Revise & Resubmit, Rejected, Closed.
* **Change Order** — CO type (T&M, Lump Sum, Unit), Reason, Responsible Party, Amount Requested, Amount Approved, Schedule Days. States: Identified, Pricing, Submitted, Approved, Rejected, Billed. SLA: Identified must be submitted within the contract notice hours.
* **Delay Notice** — Event Date/Time, Notified Party (name/company/method), Location (grid/level/area), Cause (Late Delivery, Fab Error, AB Out of Tolerance, Access Not Ready, Design Conflict, Weather, Other), Responsible Party, Crew Size, Crew Hours Lost, Crane Standby Hours, Schedule Impact Days, Cost Impact, Affected Sequences, Request for Direction. States: Identified, Notice Sent, Acknowledged, Resolved, Disputed. SLA: Identified goes Delayed when the contract notice window (project notice hours) is exceeded; At Risk at 75% of the window.
* **Backcharge** — Party charged, Cause (Fab Error, Detailing Error, Missing Material, Field Fix), Labor Hours, Labor $, Equipment $, Material $, Total (formula). States: Documenting, Submitted, Accepted, Disputed, Recovered.
* **Delivery Issue** — Load #, Issue (Short, Damaged, Wrong Piece, Late, Out of Sequence), Pieces affected. States: Reported, Fabricator Notified, Resolved.
* **Safety Observation / Punch / Risk** — generic presets.
* **Bid Pipeline (intake)** — GC, Bid Due Date, Est. Tons, Est. Contract Value, Est. Margin %, Win Probability, Strategic Fit (1–5), Risk (1–5). Weighted score ranks the pipeline. "Convert to Job" creates the project when awarded.
* **Responsible Party** on every log: Erector, Fabricator, Detailer, GC, EOR, Architect, Owner, Other.

**Defaults:** job roles (Project Manager, Superintendent, Foreman, Journeyman Ironworker, Apprentice, Crane Operator, Welder, Oiler) with rates; time codes (Regular, Overtime 1.5x, Standby/Delay, T&M Extra Work, Travel, Yard); expense codes (Crane Rental, Equipment Rental, Fuel, Bolts & Consumables, Welding Supplies, Per Diem, Mileage, Freight, Permits); document categories (Contract Drawings, Erection Drawings, Shop Drawings, Specifications, Delivery Tickets, AB Survey, Photos, Correspondence, Other) with sheet # and revision.

**Dashboard:** tons erected vs plan (S-curve), late/at-risk deliveries, open RFIs by age, CO $ pending vs approved, delay notices at risk of late notice, backcharges outstanding, crew hours this week.

**Bootstrap vs demo data:** system defaults above (roles, codes, calendars, log presets) are installed once by a versioned bootstrap. Demo jobs are created only by the admin "Load demo data" action.

## 9. Supplied Drawings update (2026-11-05)

Integrate the supplied ZIP as an additive module using the existing design and permissions. `client/src/pages/job/Drawings.tsx` and `client/src/features/drawings/` provide the register, forms, file import, sheet/revision and set drawers. `shared/drawings.ts` holds pure transition and release rules; `server/routers/drawings.ts` enforces them with per-job authorization and transaction locks. Four new tables and migration 0004 store sets, sheets, revisions and recorded set issues. Existing task/job deletion paths unlink or clean drawing records. Files use durable project storage. Sign-off and review status record document control; they do not replace EOR/GC approval or authorize fabrication by the erector. Apply checked-in migrations with `pnpm db:migrate`, never reset existing data.

## 10. Move & assign usability (2026-11-05)

Request: "sequence and tasks should be easier to move around and assign."

- **Shared planners** (`shared/taskOps.ts`): pure functions for WBS move planning (`planMove`, `resolveDrop`, `zoneFor`), date shift (`planShift`) and assignment merge (`mergeAssignments`), used by both the server and the client so previews match results. Unit-tested in `server/taskOps.test.ts`.
- **Server** (`server/routers/tasks.ts`): `bulkMove` (one transaction, renumber, strip links from a leaf that becomes a summary), `shiftDates` (work-day shift on the job calendar; SNET for automatic tasks; started tasks skipped; reports held tasks), `bulkAssign` (add/remove/replace over detail tasks; follow + notify). All gated by `task.edit`, logged to activity and emitted as webhook updates.
- **Client** (`client/src/features/tasks/`): `useTaskOps` (mutations, toasts, link-removal confirm), `useWbsDrag` (handle-only HTML5 row drag, before/after/into zones), `AssignPopover`/`AssignCell` (searchable picker with rollups), `BulkDialogs` (Move to…, Shift dates…). Wired into Sequences & Tasks, Gantt (grip, Crew column, summary-bar shift) and Board cards.
- **Verification**: `scripts/taskops-safe-smoke.ts --run` uses dedicated temporary jobs/users and removes only its own fixtures.
## 11. Dashboards, personal settings, reports + recommended additions (2026-11-07) — APPROVED
Approved scope (2026-11-07 06:36): A, B, C, plus D2 (3-week look-ahead), D3 (print/PDF packages), D5 (crane & equipment calendar), D6 (admin data export/backup) and scheduled reports (weekly/monthly in-app snapshots). D1 (pay applications) and D4 (certifications) were not selected and are not built.
Request: "add dashboard templates, user settings that lets them highly customize the app. Reports as well. Add anything else the app truly needs to make it effective."
Existing base: saved-report dashboards (≤10 report widgets, S/M/L), built-in portfolio dashboard (`dashboard.portfolio`: tons S-curve, deliveries, RFI aging, delay notices, CO/backcharge money, crew hours, milestones, delayed tasks), report builder (sources jobs/tasks/time/expenses/logs/deliveries/progress; table/bar/line/pie; CSV), Account page (read-only profile + API tokens), theme toggle.
### A. Dashboard templates and richer dashboards (required)
- Widget types: saved report (existing); KPI tile (one number, optional target + green/amber/red thresholds); built-in steel widgets reusing portfolio computations (tons erected vs plan, late/at-risk deliveries, open RFIs by age, CO $ pending vs approved, delay notices near notice deadline, backcharges outstanding, crew hours this week, milestones next 30 days, delayed tasks, my approvals, drawings awaiting review); note tile.
- Dashboard filters (jobs, workspace, date range) applied to every widget. 12-column grid, sizes S/M/L/Full, drag to reorder, up to 16 widgets.
- Template gallery (code-defined, versioned): Executive Portfolio, PM Weekly (one job), Superintendent / Field, Fabrication & Deliveries, Cost & Change Orders, Safety & Delays, Estimating / Bids. "Use template" creates the user's own editable copy plus any reports it needs; nothing is shared until the user shares it.
- Admins can save any dashboard as a company template. Sharing: private, everyone, or chosen security roles. "Set as my home".
- Widgets show only data the viewer may see (project.view; money needs the financial privilege).
### B. Personal settings (required) — Settings page, saved per user on the server, cached locally for instant load
- Appearance: theme, text size (S/M/L/XL), density (comfortable/compact), high-contrast mode, reduce motion, default 3D quality.
- Home and navigation: start page, pinned jobs (top of menu and search), reorder/hide menu items, choose the 4 phone bottom-bar shortcuts.
- Formats: date format, time zone, week start (Sun/Mon), weight (tons / lbs / metric t), length (ft-in / decimal ft / mm), money (full / $K).
- Saved views for Jobs, Sequences & Tasks, Logs, Deliveries, Drawings, Timesheet: visible columns and order, filters, sort, grouping; a default view per list; shareable.
- Notifications: per-event on/off (mentions, assignments, approvals needed, RFI response due, late delivery, delay-notice window, drawing review, CO status), quiet hours, daily in-app digest. Email is not available until an email provider is connected.
- Profile: user edits phone and title; admin-controlled fields stay admin-only.
- Company defaults (Admin → Defaults): admins set what new users inherit; users override; "Reset to company defaults".
### C. Reports (required)
- Template library: Weekly job status, Tons erected by week vs plan, Delivery performance by fabricator (on-time %), Late/at-risk deliveries, Open RFIs aging, Submittal log, Change order log, Delay notice compliance, Backcharge recovery, Crew hours and labor cost by job/week, Equipment hours (operating vs standby), Timesheet summary by person, Expenses by code, Job cost vs budget and margin, Bid pipeline and win rate, Drawing register status.
- New sources: drawings (sheets/revisions), daily-report crew lines, daily-report equipment lines, bids.
- New outputs: KPI number, stacked bar, table with group subtotals and grand total, matrix/pivot (rows × columns, e.g. tons by job × week).
- Run-time parameters ("ask for job / date range when run"). Export: CSV (existing), Excel .xlsx (adds `exceljs`), print/PDF layout with logo, title, filters and page numbers (browser Save as PDF).
- Optional: scheduled reports — weekly/monthly snapshot saved and in-app notification to chosen users.
### D. Recommended additions (user to choose)
1. Pay applications: schedule of values per job (contract lines + approved CO lines); monthly application with this period, stored materials, % complete (suggested from erected tons), retainage with release, previous applications, balance to finish; Draft → Submitted → Approved → Paid; printable application and continuation sheet; feeds Financials (billed to date, A/R).
2. 3-week look-ahead: by job/foreman; sequences and tasks active in the next 3 weeks with deliveries and holds (RFI, drawing, late load) flagged; printable for the field huddle.
3. Print/PDF packages: daily reports, RFIs, delay notices, change orders, delivery issues and dashboards with company header, ready to send to the GC.
4. Crew certifications and expirations: OSHA 10/30, qualified rigger, signal person, crane operator, welder (process/position), fall protection, connector, aerial lift/forklift; expiry dates, card photo, 30-day expiry alerts, warning when assigning an unqualified person.
5. Crane and equipment calendar: which crane/lift is on which job when, double-booking conflicts, linked to daily-report equipment hours.
6. Admin data export/backup: one ZIP of all jobs, logs, time and cost data as CSV.
### Implementation notes
- One additive migration (`0006`, applied): `user_prefs` (userId PK, sparse override JSON, version), `saved_views`, `dashboard_templates`, `report_schedules`, `report_snapshots` (one row per recipient, run with that recipient's permissions), `equipment_bookings`; `dashboards` gains nullable `description`, `filters`, `shareRoleIds`, `templateKey`. `dashboards.widgets` JSON gains optional `type/config` fields; existing dashboards and reports keep working unchanged. Applied with `pnpm db:migrate`; no existing rows are rewritten.
- Pure shared modules with unit tests: `shared/prefs.ts` (schema, defaults, merge), `shared/units.ts`, `shared/dashboardTemplates.ts`, `shared/reportTemplates.ts` (+ `shared/payApp.ts` if chosen). Server enforces permissions per procedure. Formats/units flow through `client/src/lib/format.ts` so every screen follows the user's settings. Existing executive light/dark design retained; all new UI keeps WCAG AA text contrast.
- Phasing: Phase 1 = A + B + C; Phase 2 = chosen D items.

## 12. Model zoom fix and field tools (2026-11-08, requested by Nick)
Request: "zoom on model runs out of gas; add optional tools such as a foot and inches calculator, steel weight calculator,
as well as crane lift plan tool where you can simulate potential loads; interactive — crane position, loads, etc. are variable and can be modified."

### 12.1 3D zoom (Viewer3D.tsx)
Cause: OrbitControls zoomToCursor moves the camera a fixed fraction of its distance to the pivot per wheel notch; the pivot is re-placed
in front of the camera, so steps shrink geometrically and stop at minDistance (0.8 ft or radius/150). Fix: on a wheel gesture, re-anchor
the pivot depth along the current view axis at the steel under the cursor (BVH pick, no view jump); when the camera reaches the pivot
and the user keeps zooming in, dolly through along the cursor ray at a steady scene-scaled step; same re-anchoring at pinch start; small
minimum distance for connection-level inspection. Orbit then pivots around what the user zoomed to.

### 12.2 Tools (optional per user)
- New menu item "Tools" (/tools hub). Optional: users hide it in Settings → Menu (existing navHidden); hiding it also hides the top-bar
  quick-tools button. Quick-tools drawer (feet-inch calculator + steel weight) opens over any screen, including Model and Drawings.
- Feet-inch calculator (/tools/calculator): construction-calculator entry (12' 6-3/8" + 4' 9-1/2"), + − × ÷, length×length = sq ft,
  length÷length = ratio, fraction rounding 1/8–1/64, decimal ft/in/mm/m conversions, paper-tape history, right-triangle/slope solver
  (rise/run/diagonal/angle/pitch) for stairs and bracing. Pure parser/formatter in shared/feetInches.ts with tests.
- Steel weight calculator (/tools/weight): line items (qty × shape × length) for W/S/M/HP/C/MC/WT/L/HSS rect+round/Pipe Std/XS/XXS,
  plate (thickness × width × length) and bars; lb/ft from the designation or AISC nominal-dimension formulas (A × 3.4 lb/ft per in²);
  totals in lb and tons, optional connection allowance %, copy/CSV. "Use as lift load" hands the total to the lift planner.
  Pure logic in shared/steelWeight.ts with AISC reference tests.

### 12.3 Crane lift planner
- Saved per job: job tab "Lift plans" (/jobs/:id/lifts, /jobs/:id/lifts/:planId), printable at /print/lift/:id; scratch planner at
  /tools/lift-planner (browser-only, "Save to job"). Table lift_plans (migration 0007, additive): projectId, name, status
  draft|issued|void, version (optimistic concurrency), data JSON (shared/lift.ts zod schema), created/updated/issued by/at.
  View = project.view; create/edit/issue/void/delete(draft only) = project.edit, all server-checked.
- Interactive: plan view (crane center, outrigger footprint, tail swing, radius rings, max-reach circle, pick/set points, buildings,
  power lines, job model pieces in plan; everything draggable or numeric), elevation section through crane and hook (boom at computed
  angle, tip and hook height, load, rigging, obstacles), simulation slider/play along the swing path with live radius, boom angle,
  chart capacity and % of capacity. Multiple lifts per plan with a summary table (governing lift).
- Load: manual weight, steel weight calculator, or job model pieces (weights from the model); rigging items and hook block/deductions.
- Load chart: user enters the actual manufacturer chart (grid editor + paste from spreadsheet). Reading rule (NCCCO / manufacturer
  notes): radius between rows → next larger radius; boom length between columns → smaller rating of next shorter/longer column; blank =
  not rated; never interpolate. A clearly labelled fictional demo chart exists for training; plans using it cannot be issued.
- Checks: % of chart (critical-lift threshold default 75 %, editable; >100 % or not rated = fail), hook height at set and over obstacles,
  boom-to-structure clearance, OSHA 1926.1408 Table A power-line clearance along the path plus 20 ft / 50 ft (>350 kV) work-zone notice,
  tail swing vs obstacles, ground bearing (outrigger load ÷ mat area vs allowable), wind vs limit. Issue requires a non-demo chart and
  no failing check. Persistent disclaimer: planning aid; the crane's chart, the operator and the qualified lift director govern.
- Pure math in shared/liftMath.ts (tested); server re-evaluates on issue.

## 13. Fullscreen, IFC/GLB model import, lift planner fullscreen + overlays, Gantt inline editing (2026-11-08, requested by Nick)

Request: "add a full screen option to the 3d model, an ifc/glb file upload option, a full screen option for the crane lift planner with overlay options, inline editing and controls for the gantt chart". Design: keep the existing executive steel styling; bright, crisp, high-contrast text in light and dark (no dark-on-dark).

**Shared fullscreen** — `client/src/hooks/useFullscreen.ts`: Fullscreen API on a container element, with a CSS fixed-overlay fallback where the API is missing (iPhone Safari); Shift+F toggles (plain F stays Fit in the 3D viewer and types in the Gantt grid), `Esc` exits; the page keeps its state (no route change, no remount).

**3D model fullscreen** — a Fullscreen button in the 3D viewer toolbar (Model tab and the verification/erection workspace views); toolbar, selection/bulk bars and the piece panel stay usable in fullscreen.

**IFC / GLB import (per job, Model tab → "Imported models")**
- Upload `.ifc` (IFC2X3 / IFC4 / IFC4X3) and `.glb` (glTF 2.0 binary, optional Draco) up to 150 MB; magic-byte/format checks on the server; files stream through `POST /api/model-imports/upload` (session auth, `project.edit`, byte counting, no whole-file buffering) to project storage; served back only through `GET /api/model-imports/:id/file` (same auth as drawings; storage URLs never exposed). Soft delete (storage has no delete).
- Tables `model_imports` (job, name, format, file key/size/sha256, status, element count, IFC schema/application metadata, placement transform, visibility, version) and `model_import_elements` (IFC GlobalId, IFC class, name, piece/assembly mark, profile, material/grade, length, weight, storey, centre point). Migration 0008, additive only.
- IFC parsed in the browser with `web-ifc` (MPL-2.0, lazy-loaded WASM in a Web Worker); GLB with three.js GLTFLoader (+ DRACOLoader). The uploader's browser extracts the element index (piece marks from Tekla/SDS2/Advance property sets where present) and saves it in chunks; the server validates every chunk.
- Imported models render as layers in the same viewer as the drawing-derived model: per-layer show/hide, opacity/x-ray, placement (offset, rotation, units) to align with the drawing model; picking shows IFC properties; IFC members are pickable and selectable like model pieces.
- IFC members join erection tracking for ALL model pieces: key `ifc:<GlobalId>` (stable across detailer re-issues so status carries over), colour-by-erection-status, bulk stage actions, and "Plan a lift" with the member weight. GLB files are visual reference only (no stable IDs).

**Lift planner fullscreen + overlays** — Fullscreen button on the job and scratch planners; in fullscreen: plan/elevation/split layout, floating live readout (radius, boom angle, chart capacity, gross load, % of capacity, check status), simulation controls, Inspector as a collapsible side drawer; an Overlays menu (persisted per user): grid + scale bar, chart radius rings, capacity rings at the current boom, critical-lift zone, swing path, crane envelope (tail swing / outriggers), obstacle labels/heights, power-line Table A clearance and 20 ft / 50 ft work zones, 3D model pieces, dimension labels, north arrow.

**Gantt inline editing and controls** — spreadsheet-style inline editing in the WBS grid (task name, duration, start, finish, % complete; crew popover stays): click/F2/Enter or typing starts editing, Enter commits and moves down, Tab/Shift+Tab across cells, Esc cancels, arrows move the active cell; commits go through the existing tasks API (update / moveDates) so the scheduling engine, privileges (task.edit vs task.progress) and activity log apply; summary rows' rolled-up fields are read-only. Row controls: add task below, add subtask, add milestone, indent/outdent, move up/down, delete (confirm) via a row menu, right-click and shortcuts. Toolbar: zoom in/out (+ Ctrl+wheel), fit project, Gantt fullscreen, search/filter (keeps parent rows), column show/hide, dependency-line toggle; drag the bar's progress handle to set % complete.

## 14. Auto builder (replaces the CAMI-only builder) and plans without grid lines (2026-11-08)

Problem (TSMC, project 26-006): the 3D model placed nothing. Every canopy plan has no grid bubbles, so `MS.place` dropped
it ("no grid lines read"); elevations/isometrics were labelled "use Stair builder … non-plan geometry" (a CAMI-era rule);
top-of-steel was never found because the note reads `T.O.STEEL EL.(+)= 13'-8''` (sign before `=`), and one plan sheet holds
two views at different T.O.S. (HIGH 13'-8", LOW 11'-8"). The "CAMI auto builder" only knows CAMI's three stairs.

Approach:
- `client/src/features/model/autoBuild.ts` (pure, no DOM): from a page's positioned text and line work it finds the view
  titles (PLAN / ELEVATION / SECTION / DETAIL / ISOMETRIC, larger than body text, not KEY PLAN, not the title block), each
  plan view's T.O.S. note (under its title, else the U.N.O. note inside it), match lines (`MATCH LINE A-A`, tag beside it,
  the long line next to the text), and finish grade (`FINISH GRADE … EL. 0'-0`). `assemble` joins plan views that share a
  match-line tag (pairing within the same sheet family, or the REFER SHEET hint, when a tag repeats), translating each view so
  its match line lands on its partner's, and stores the result.
- Stored as `settings.auto` (shared/autoModel.ts zod schema; saved through the existing versioned saveSettings, server
  validates). Per read key: sheet role and plan views (title anchor, T.O.S., shift, group, how placed). Base = finish grade.
- `MS.place`/`MS.build` use `settings.auto` only for reads the grid rules leave unplaced (no grid lines). Grid-placed reads are
  untouched, so existing models (CAMI) and their erection keys do not change. Pieces take their view's T.O.S.; column labels
  snap to the clearly nearest unused frame end within 7 ft (every other end at least 1.5x as far; one column per end) and
  run down to the job base, else the drawings' finish grade, else 12 ft.
- Reasons are honest: stair sheets → Stair builder; isometrics → reference; elevations/sections/details → not a plan;
  anchor-bolt plans → no framing; plans without grids → "run the Auto builder". Model3D lists them grouped by reason.
- `AutoBuilder.tsx` replaces the "CAMI auto builder" tab entry with "Auto builder": one button reads unread sheets, analyses
  the pages that need it, saves, and shows a 3D preview plus a per-sheet report. The stair-assembly generator (the former CAMI
  builder) stays available inside it, de-branded, only when the job's sheets match a stair profile or a draft exists.
- Typical members (TSMC reads hold only the labeled ~25% of the steel; drawings label one member and draw the rest the
  same): on plans it places, the Auto builder adds each unlabeled member line drawn at the member line weight inside a view's
  framing whose direction and length match a labeled piece of that read (within 3%), with that piece's size, as a
  Needs-review piece noted "typical of …". Double lines merge to one centreline; lines that coincide with any existing piece,
  including rejected ones, are skipped, so a rebuild adds nothing twice and never restores a rejected piece. Saved to the
  read through the existing versioned read save, so they appear on Sheets review, in takeoff and in erection tracking.
- Reader rules (reader.ts, scored) are not changed. The T.O.S. regex fix applies to new reads only.

## 15. Every steel member read, identified and labelled (2026-11-08)

Request: "3d model should read and pick up other steel members such as angle (abbreviated in drawings as "L"), all steel
components shown on drawings should be identified and labled. Piece marks should also show up and assigned to each piece
in the model."

Diagnosis on the real TSMC PDFs (reader v4, `/home/ubuntu/sbp_brief/TSMC-NOTES.md`): sizes with stacked fractions are
split into several text items (`HSS8X6X` + `1` + `4`, `HSS3-` `1` `2` `X3-` `1` `2` `X` `1` `4`); the fraction digits
join the label block as extra rows, the 4-row block limit then drops the description row and the frame line falls outside
the search window, so every *marked* frame (501FR101–104) was left unplaced and the pieces that were placed carry no
mark. The size grammar has no `L`, `2L`, `PIPE`, `PL` or round HSS; span callouts (`(7 PLC'S)` with a dimension line
across seven purlins) are not read; angle callouts' leaders start at the mark row, not the size row.

Implementation:
- **Reader v5** (`client/src/features/model/reader.ts`, `READER_VERSION` 5): a text pre-pass joins stacked fractions and
  their continuation text into size-like labels; broadened size grammar (W, S, M, HP, C, MC, WT, MT, ST, HSS rectangular/
  square/round, L, 2L, PIPE, PL/FB) with whole, decimal, fractional and mixed (3-1/2) dimensions; the row under the size
  (FRAME, COLUMN, ANGLE_ASM, PURLIN, HSS …, parentheticals such as (ABOVE) removed) is the piece's description `desc`; the
  row directly above the size accepts any piece-mark form (B12, 2B3, 501AA101); a column is a C-prefixed mark or a
  COLUMN/POST description; the leader search also starts from the mark row; a span callout "(N PLC'S)" with a thin
  dimension line crossing exactly N heavy parallel lines places N members, each joined across CAD breaks and trimmed at
  its supports (a count that does not match is left unplaced with the reason). Existing v4 results stay: on the 20 TSMC
  sheets v5 must keep every v4 member and add the angles, purlins and marks.
- **Data**: optional `desc` (≤ 32 chars) on read pieces, columns, left-over labels and other-view entries (client types,
  `MD.fromRead`/`MD.clean`, server zod); `MPiece`/`MCol` carry mark and description into the 3D model; typical members
  copy their source piece's mark and description (noted as typical, for checking). No migration (JSON data).
- **Auto builder**: re-reads sheets read by an older reader version only when nothing on them was reviewed by hand (all
  pieces still `auto`) and no verification/erection records exist for their pieces; hand level/T.O.S. carry over as
  today; the report lists sheets kept and why.
- **3D model**: section shapes for round HSS and pipe (tube), plate/flat bar, double angles and tees; nominal dimensions
  parse fractions; a "Marks" control (Off / Marks / Marks + size) draws screen-space piece-mark labels with decluttering
  (unmarked pieces show their size); the selection card shows mark, size and description.
- **Pieces list**: Description column, and a "Components found" list per sheet: every steel callout the reader
  identified (mark, size, description) with its status — in the model, column, other view, or not placed and why.
