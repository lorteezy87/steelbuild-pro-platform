# Look-ahead and print packages

The portfolio route `/lookahead` and job tab `/jobs/:id/lookahead` use one read-only look-ahead service. The planning window is three inclusive calendar weeks beginning at the user's preferred week start (`sun` or `mon`, Monday by default). Organization time zone determines today; date arithmetic never converts plain job dates through local time.

## Crew / foreman filter

A person matches a task when assigned directly, assigned to one of its ancestors (sequence assignments flow down), or assigned to a descendant (sequence summary flows up). Siblings are not implicitly related. Daily-report foremen in the selected window also match work through their report's crew/task lines. A report with no task-specific crew lines matches that foreman's job. There is no separate crew-lead table, so all assigned people and report foremen are offered as candidates. This rule is shown in the UI and the printable document.

## Calendars, deliveries and holds

The 21-calendar-day layout preserves alignment for jobs with different working weeks, holidays and overtime-day overrides. Bars appear only on working days obtained from the existing job calendar service. Need-on-site (`N`) and promised (`P`) markers retain their actual dates even on non-working days. The accompanying delivery list identifies load, dates, status and risk.

RFIs use workflow `linkedTaskId`, or the linked load's `sequenceTaskId` where applicable. Closed/end-state RFIs are excluded. Drawing sheets use their existing `sequenceTaskId`; any status other than `REL` is not released. Linked late/at-risk loads use the shared `deliveryRisk` rules, including short or damaged receipt. Holds targeting a sequence affect descendants and appear on the sequence summary. Unlinked RFIs and drawings are explicitly labeled job-level. Unassigned loads appear in the job delivery row, not as fabricated sequence holds. RFI details require `log.view` in addition to visible job and job-module access.

## Print behavior

`/print/lookahead/:projectId|all?from=YYYY-MM-DD&foreman=<id>` uses landscape letterhead, legend, day-grid, delivery list, linked holds, notes and a foreman signature. The optional `jobs=1,2` query parameter preserves multi-job screen filters. Daily and log print buttons open new tabs and print saved records; unsaved editor changes are not silently saved.

The print router composes existing guarded daily-report/workflow/collaboration reads. Daily deliveries are matched by job and received date because reports have no delivery-link table. Daily field photo thumbnails include PNG/JPEG/WebP/GIF attachments. Logs-only users can print logs and comments but do not acquire job-document access through the print endpoint; attachment lists follow the existing job-module document permission. Global logs cannot have document attachments in the present job-owned document schema.

PDF output is the browser's Save as PDF, not a server-side PDF generator. The shared print wrapper waits for letterhead, image load/error and fonts before enabling its print action or auto-printing. Uploaded logos accept only PNG/JPEG/WebP, validate MIME and magic bytes, reject SVG and files over 1 MB, and use durable app storage paths. Logo uploads/removal are applied when the administrator saves the profile; no existing storage files are destructively deleted.
