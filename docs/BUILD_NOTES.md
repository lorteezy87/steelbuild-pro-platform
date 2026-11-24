# Build progress notes (for resuming work)

Project dir: /home/ubuntu/keystone (webdev project "SteelBuild Pro", server+database, MySQL via Drizzle, Manus OAuth).
Plan: plan.md (approved: all 3 phases, steel erector pack, name SteelBuild Pro). Outcomes: TODO.md.

## Done

- drizzle/schema.ts — full schema (45 tables) migrated (0001, 0002). wf_apps has dueDateLabel + config json.
- server/engine/calendar.ts (WorkCalendar, usHolidays, todayIn), scheduler.ts (schedule, findCycle, CycleError), projection.ts (projectTask, projectPercent, projectHealth, earnedValue)
- server/engine/engine.test.ts — 14 tests passing (`npx vitest run server/engine`)
- shared/domain.ts (privileges, access types, steel vocab), shared/formula.ts (safe parser), shared/filters.ts (relative dates, API filter, sort)
- server/security/access.ts (pure deny-wins evaluator), guard.ts (loadSecurity, sec(ctx) memo, requirePriv, hasPriv, visibleProjects, requireAdmin, invalidateRoleCache)
- server/\_core/trpc.ts (passive/inactive blocked, createCallerFactory export), context.ts (sec, quiet)
- server/db.ts (db(), upsertUser: link local: placeholder by email, first user admin)
- server/webhooks/dispatcher.ts (HMAC sign, enqueue, retry), server/services/events.ts (logActivity, notify, notifyFollowers, follow, resolveMentions, emit, userNames)
- server/bootstrap/presets.ts (roles, job roles, codes, 10 workflow app presets), bootstrap/index.ts (ensureBootstrap v1 in transaction, getSetting/setSetting, installApp)

## Done (continued)

- shared/delivery.ts (deliveryRisk), services/calendars.ts (getCalendar cache, orgToday), services/recompute.ts (recomputeProject/WithDownstream/All, projectCosts, wbsCodes; late loads flag sequences at_risk)
- services/customFields.ts (getDefs/getValues/saveValues/maskFinancial/rollupTaskFields/deleteValues), services/templates.ts (applyErectionTemplate), services/wf.ts (createItem, transitionItem, refreshItem, sweepSla, computeSla, itemLabel, getApp, getAppStructure)
- routers/\_util.ts, admin.ts (needs services/demo.ts loadDemoData(userId)), ref.ts (ref.all, unreadCount, orgName), projects.ts, tasks.ts, baselines.ts, deliveries.ts, dailyReports.ts, time.ts, expenses.ts
- routers/wf.ts (app, list, get, create, update, transition, remove, summary, convertBid via createCallerFactory(projectsRouter), designer.\*, jobCompanies, fieldDefsFor)
- routers/customFields.ts (defs, allDefs, upsert, remove, testFormula, values, saveValues for user/company)
- routers/resources.ts (workload weekly, equipmentConflicts), routers/financials.ts (summary + changeOrderTotals export)
- ensureBootstrap() now called in protected middleware (server/\_core/trpc.ts)
- dailyReports approve skips crew lines w/o userId
- Routers NOT yet mounted in server/routers.ts
- shared/filters.ts: Filter {field,op,value}; ops eq ne gt gte lt lte in nin contains starts empty notempty between range; DATE_RANGES today,this_week,last_week,next_week,this_month,last_month,next_month,next_30,last_30,overdue; applyFilters(rows,filters,today), sortRows(rows,[{field,dir}]), parseApiFilter(obj), resolveDateToken
- WorkCalendar: isWorkDay, toIndex, fromIndex, nextWorkDay, addWorkDays, workDaysBetween (inclusive), hoursPerDay

- shared/reports.ts (REPORT_SOURCES jobs/tasks/time/expenses/logs/deliveries/progress, ColumnDef, caps), services/reports.ts (sourceColumns, loadRows exported, runReport)
- routers/reports.ts (sources, columns, list, get, run, runSaved, save, remove, star, dashboards, dashboard, saveDashboard, removeDashboard)
- routers/collab.ts (comments, addComment, removeComment, followState, setFollow, notifications, markRead, activity, documents, upload base64, updateDocument, removeDocument)
- routers/integration.ts (tokens, createToken, revokeToken, eventNames, webhooks, upsertWebhook, removeWebhook, deliveries, ping, redeliver)
- routers/dashboard.ts (portfolio, jobTons; tonsCurve export)
- services/demo.ts loadDemoData (3 jobs 26-101/102/103, crew passive users, deliveries, approved daily reports, logs, bids, 4 reports + PM Weekly dashboard)
- server/routers.ts mounts: ref admin projects tasks baselines deliveries daily resources time expenses financials wf customFields reports collab integration dashboard
- server/api/v2.ts REST (GET list/:id for jobs,tasks,timeEntries,expenses,logItems(?app=),deliveries,dailyReports,users,companies; POST jobs/tasks/logItems/deliveries; PATCH; DELETE tasks/logItems/deliveries) mounted at /api/v2
- server/jobs/index.ts startJobs() (SLA sweep, webhook retry, daily reforecast) started on listen
- SERVER COMPLETE; tsc clean as of 14:43

## Next

- Client: shell (left rail), routes, pages. Client routes use /jobs/:id/... (links in notifications: /jobs/:id, /jobs/:id/tasks?task=, /jobs/:id/daily/:rid, /jobs/:id/logs/:appKey/:itemId, /bids/:id)
- REST /api/v2 via createCaller; jobs sweeper (SLA + webhook retry); demo data
- client: shell, pages, Gantt, Kanban, etc.

## Smoke test (14:50)

- scripts/smoke.ts: creates local:smoketest-admin, loads demo, exercises routers + REST. All OK after fixes.
- DB currently holds smoke data. MUST WIPE before delivery: node wipe.tmp.mjs (truncate all non-drizzle tables), then restart dev server so bootstrap reinstalls and the owner becomes first-user admin.

## Client foundation (14:56)

- index.css: SteelBuild Pro tokens (--ks-graphite/bone/paper/rule/orange/green/amber/red/blue + soft), classes .num .label-caps .hazard .hazard-amber .title-block .ks-panel .ks-panel-head .ks-table .ruler-ticks; html 14px; IBM Plex Sans/Mono via index.html
- lib/format.ts (parseDay,toDay,addDays,diffDays,weekStart,dow,fmtDate,fmtDateShort,fmtDateTime,fmtAgo,fmtMoney{cents,compact},fmtNum,fmtTons,fmtHours,fmtPct,initials,fileToBase64,errMsg)
- lib/ref.ts useRefData() -> {ref, userName, user, companyName, company, app(key), appById, jobRoleName, equipmentName, canGlobal, isAdmin, today}; RouterOutputs type
- components/ks/Status.tsx (BrandGlyph, Wordmark, Pill tone, ScheduleHealth, CostHealth, PriorityBadge, SlaBadge, DeliveryRiskBadge, StateChip, ProgressBar, scheduleTone, costTone)
- components/ks/Layout.tsx (PageHeader, TitleBlock, Panel, Kpi, EmptyState, Loading, ErrorState, Field, TabStrip)
- components/ks/Controls.tsx (RecordDrawer, SimpleSelect, UserSelect, CompanySelect, DateInput, NumberInput, ConfirmButton)
- components/ks/CustomFields.tsx (CfDef, CfValue, CfInput, CfForm, CfDisplay)
- components/ks/Collab.tsx (CommentsPanel, FollowButton, ActivityFeed)
- NEXT: shell/AppShell.tsx, SignIn, pages/job/JobContext+JobLayout, App.tsx routes w/ lazy placeholder pages, then fan out page groups A–E to subagents.

## Fan-out (15:05) — see client/CONVENTIONS.md for rules

- A1 job_eFqQzTJN: Schedule (Gantt) + Board; features/gantt, features/board
- A2 job_dRqXmrkQ: Jobs, Overview, Tasks, TaskDrawer, Baselines, Team; routers projects/tasks/baselines
- B job_BjSTNzye: Deliveries, DailyReports, Logs, LogsIndex, Bids; routers deliveries/dailyReports/wf
- C job_6zhb4aHV: Timesheet, Expenses, Approvals, Resources, Financials, MyWork; routers time/expenses/financials/resources
- D job_OTTv9Y0y: Portfolio, Reports, ReportEditor, Dashboards, DashboardView, Documents, Activity; routers dashboard/reports/collab
- E job_Dvtn56cJ: admin/\*, ApiDocs, Account; routers admin/customFields/integration
- Lead added: daily.pending, ref.badges (shell Approvals badge)
- Logo uploaded: https://files.manuscdn.com/user_upload_by_module/session_file/310519663275712473/iLfAFswbKkOjVlNC.png -> app.config.ts logoUrl; client/public/favicon.svg linked in index.html
- server/sla_hmac.test.ts added (SLA + HMAC) — passes. Full vitest suite: engine + sla_hmac pass (auth.logout test failed only due to a subagent's in-progress time.ts edit at 15:07; recheck after fan-in)
- AFTER FAN-IN: tsc clean, vitest, smoke script, review each report's shared-file requests, wipe DB (truncate all non-\_\_drizzle tables; script in BUILD_NOTES Smoke section), restart dev server, validation agent, commit+push checkpoint.

## Fan-in done (15:31) + review round (15:40)

- All 6 UI builders done; commit 1e5e77e. tsc clean, vitest 39/39, pnpm build OK, smoke OK.
- Lead fixes: .gitignore `/logs` (features/logs now tracked), JobLayout Reforecast gated, vitest includes client tests, REST v2 uses loadMaskedRows, wf.designer hardening, guard helpers (hasJobModuleAccess, requireJobModule, canSeeFinancials, financialChecker).
- Validation findings in REVIEW_FIXES.md. Fixers: job_zkgzoGVN (tasks/projects/baselines/dashboard/recompute/customFields), job_LpWByI7U (time/expenses/resources/ref/daily/deliveries/financials/admin settings + approvals chain + month lock + events), job_oASOdVP1 (wf/collab/reports/REST/JobContext/JobLayout/Documents/Overview EVA).
- NEXT: tsc, vitest, build, smoke, wipe DB (scripts: check wipe.tmp.mjs exists else write), restart dev, commit + push origin main, update TODO checkboxes, deliver.
