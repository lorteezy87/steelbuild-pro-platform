# Drawings (job tab)

Drawing register modelled on SteelBuild Document Control: drawing sets, sheets, revisions, holds and set issues.

This is an **erection-only document-control register**. Fabrication and detailing remain by others. Revision sign-off and recorded review approval do not replace required GC/EOR approval, engineering review, or erection planning.

## Files

| Area                                      | File                                                                                                                                                                                                                                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules (pure, shared by client and server) | `shared/drawings.ts` — tested in `server/drawings.test.ts`                                                                                                                                                                                                                         |
| Tables                                    | `drizzle/schema.ts` (`drawing_sets`, `drawing_sheets`, `drawing_revisions`, `drawing_set_issues`; `drawing_title_blocks`, `drawing_marks`, `drawing_scales`, `model_reads`, `model_jobs`); migrations `drizzle/0004_drawing_register.sql`, `drizzle/0005_drawing_viewer_model.sql` |
| API                                       | `server/routers/drawings.ts` (`drawings`), `server/routers/model.ts` (`model`), mounted in `server/routers.ts`                                                                                                                                                                     |
| PDF core (browser)                        | `client/src/features/drawings/pdf.ts` — pdf.js 4.10.38 + pdf-lib 1.17.1 (npm, bundled): page rendering, title-block crops and text, one-page splits, page line work for the framing reader                                                                                         |
| Import                                    | `client/src/features/drawings/ImportDialog.tsx`; rules in `importModel.ts` (tested in `importModel.test.ts`)                                                                                                                                                                       |
| Viewer                                    | `client/src/features/drawings/viewer/*`; plugin contract `viewer/plugin.ts`                                                                                                                                                                                                        |
| Model (framing, 3D)                       | `client/src/features/model/*`                                                                                                                                                                                                                                                      |
| UI                                        | `client/src/pages/job/Drawings.tsx`, `client/src/features/drawings/*`                                                                                                                                                                                                              |
| End-to-end check                          | `scripts/drawings-e2e.ts` (needs a throwaway database; see below)                                                                                                                                                                                                                  |

## Import (combined PDFs, title blocks)

- Every page of every file is one row (up to 150 pages per import, 40 on phones/low-memory devices; Continue picks up
  the rest). Images (PNG, JPEG, WebP) are one page each.
- **Title blocking:** draw three boxes once — sheet no., title, revision block — on any page; they are saved per job
  (`drawing_title_blocks`). Each field is read only from its own box: from the PDF's own text, or by AI when "Read
  with AI" is on (server `drawings.readTitleBlockAI`, the job's built-in LLM; the PDF text goes along as data). Scans
  have no text: type them, or use AI.
- Revision blocks: the highest numbered revision; lettered review rounds count only when there are no numbers
  (A=1, B=2, and the row says so). The revision's date is taken from its row in the block.
- Each row says what it will do: new sheet, new revision (only when higher than every revision the sheet has and none
  is pending), already logged, older than the register, revision pending, or a number written differently from the
  register's (Use E1-1). A jump of more than 3 revisions asks first. The same sheet twice in one batch is refused.
- Adding stores each sheet's **own one-page PDF** (split with pdf-lib, so its text stays searchable) and a page image,
  as a draft revision with its revision note, date and where it came from ("Read from Set A.pdf p3", read from the PDF
  text / by AI / by hand). Rows are matched again against the register as it is at that moment.

## Viewer

Open from a sheet's preview or a revision row ("Open"), or from the Model tab. A full-screen pdf.js viewer: sharp at
any zoom, callout links between sheets (only to sheets in the register; back/forward), markups and measurements
(stored per revision in `drawing_marks`), scales (`drawing_scales`), search on the sheet and across the job, revision
overlay (older only / this only / both), and "PDF with markups". Falls back to the page image when a revision has no
PDF. Drawing files are streamed from this app (`server/drawingFiles.ts`, `/api/drawings/rev/:id/pdf|preview`) after an
access check, so the viewer never depends on the storage host's CORS.

**Layout.** Tools down the left, sheets / links / markups beside them, properties on the right; scale, snap, the markup
table, sheet and page, and zoom along the bottom. Ctrl+K finds any tool, action or sheet.

**Marking up.** A shape saves as it is drawn; its look and note are changed afterwards in Properties. Text, callouts and
cloud notes are typed on the sheet (Esc or a click elsewhere finishes; Enter is a new line). Each tool remembers its
color, line, fill, text size and opacity in this browser. After one shape the pointer is back; "Keep the tool on after
drawing" changes that. Lines snap to the drawing's own lines and to other markups; Ctrl skips snapping, Shift holds
45 degrees or a square.

| Keys                                   | What they do                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| V, Shift+V, Z                          | Select, pan, zoom. Space and drag pans from any tool                                                  |
| Tool letters                           | Shown on each tool and in Ctrl+K (`viewer/tools.ts`)                                                  |
| Drag a box, Shift or Ctrl+click        | Select several                                                                                        |
| Ctrl+Z, Ctrl+Y                         | Undo, redo: drawing, moving, notes, looks, status and deleting, kept per page until the viewer closes |
| Ctrl+C, X, V, D, A; Delete; arrow keys | Copy, cut, paste, duplicate, select all; delete; nudge (Shift: further)                               |
| Enter, Backspace, Esc                  | Finish a shape or edit its text; take back a point; drop it                                           |

**Review status.** Each markup is Open, Accepted, Rejected or Completed. Anyone who can mark up may set it (who and when
are kept); anything else about a markup is changed only by its author or an editor. The markup table filters, sorts and
exports CSV. **Stamps** carry the reviewer's name and the date and are markups only: a stamp never changes a revision's
state or its recorded review.

**Saving.** Changes show at once and are sent in order through `drawings.applyMarks` (up to 200 new and 500 changed at a
time, 2,000 markups a sheet). A deleted markup is kept for 30 days so undo brings back the same record
(`shared/marks.ts`, `server/services/drawingMarks.ts`; migration `drizzle/0034_markup_style_status.sql`). If a change is
refused, the sheet shows what the server has and offers "Try again".

## Model (framing → 3D)

The Model job tab and the viewer's Framing tab: SteelBuild's rules-only framing reader (v4, no AI, runs in the
browser) reads joist placement plans and erection plans into pieces (mark, size, length, ends), every one "needs
review" until an editor accepts, fixes or rejects it in the viewer; missed pieces are drawn by hand, snapped to the
sheet's lines. Lists by mark, lift list (heaviest first, with the job's allowance), totals, CSV, levels / top of
steel, and a WebGL 3D view (plan view without WebGL). Reads are saved per sheet revision page (`model_reads`) with a
version, so two reviewers never overwrite each other. Not ported: colouring by erection stage from daily logs
(SteelBuild Pro's daily reports don't record piece marks) and Excel export (CSV only).

## Assistant review

Header button **Assistant review** (assistant users only): reads chosen sheets, flags conflicts with sheet/detail
references, and creates RFI drafts in the RFI log for the PM to check and submit. See `docs/ASSISTANT.md` → Drawing
review.

## Rules

- **Status**: Detailing → In review → Released, or Revise & resubmit. Status changes only through actions:
  submit (needs an issued revision and nothing pending), approve / revise & resubmit (only while in review),
  place on hold (any status; remembers where it was), release hold (returns there).
- **Revisions**: draft → signed off → issued; issuing supersedes the previous issued revision. One pending
  revision at a time. Issuing sends the sheet (back) to review, so approving an old revision can never release a
  new one; a held sheet stays held and returns to review when the hold is lifted. A draft can be discarded only
  while an issued revision stays current. A draft's drawing can be replaced; a signed-off or issued revision only
  takes a drawing if it has none.
- **Holds by RFI**: a hold can name an open RFI on the job; it can't be released until that RFI is closed.
- **Set issues**: record the issued revision of every sheet the purpose allows. For erection / construction only
  released sheets that aren't on hold are recorded; the rest are listed as left out, with why. Issue numbers
  are per set.
- **Sheet numbers** are unique per job ignoring case, spaces and dash style (enforced by a unique index on the
  normalised key). Look-alikes such as `E-11` beside `E1-1` are refused.
- **Review clock**: a sheet in review more than 14 calendar days reads late (`REVIEW_DAYS`).
- **Release by erection sequence**: each sequence shows the worst state of its sheets (hold, R&R, late, review,
  detailing, released).

## Bulk actions

Uploaders can select individual sheets, use the header's **Select all visible sheets** checkbox, or shift-click a row/checkbox to select a range in displayed order. The existing per-set selection remains available. Selections hidden by filters are shown as “hidden by filters, not included” and never sent in a bulk operation.

The sticky toolbar includes revision sign-off/issue, **Review status** (submit, record GC/EOR approval, revise & resubmit, hold with a reason/optional open RFI, release hold), **Edit fields…**, and **Delete…**. Review menu items show eligible counts and disable at zero. Every edit field defaults to **Leave unchanged**; sets, sequences and review dates can be explicitly cleared. Delete confirmation lists the count and first sheet numbers and requires typing `DELETE` if issued revisions are included. Sheets sent on set issues still require `project.edit` to delete; an uploader's mixed batch skips those protected sheets.

New procedures (maximum 500 unique sheets per batch). `bulkAction` needs `document.upload` for submit/revise/hold and `drawing.release` for approve/release hold; revision sign-off/issue and `bulkRemove` need `drawing.release`:

- `drawings.bulkAction({ projectId, action, items: [{ sheetId, expectedRevisionId? }], holdReason?, holdRfiId? })`
- `drawings.bulkEdit({ projectId, sheetIds, patch: { setId?, sequenceTaskId?, ballInCourt?, sentDate?, returnedDate? } })` — omitted fields stay unchanged; nullable fields clear with `null`; status cannot be edited.
- `drawings.bulkRemove({ projectId, sheetIds, confirm: "DELETE" })`

Each returns `{ done, skipped: [{ sheetId, sheet, why }] }`. The server locks the project before sheets, validates every sheet's job before changing anything, and uses the same action rules, activities and dependent-record cleanup as single-sheet operations. Foreign-job/missing sheets or invalid set/sequence links reject the batch. Ineligible status actions, stale/missing observed issued revision IDs, blocked RFI holds and incompatible review-date edits are skipped with reasons. Approve/revise only apply to the exact issued revision the user saw. Toasts report completed/skipped counts; successful responses refresh drawing queries and clear selection.

Verification uses `server/drawings-bulk.test.ts` for pure safeguards and extends the isolated `scripts/drawings-safe-smoke.ts` checks. Never test bulk writes against existing managed-database records. Durable drawing objects have no physical-delete API in the current runtime; like single-sheet deletion, removing their database records revokes their access-checked app URLs but does not physically erase those objects.

Bulk verification (2026-11-06): `npx tsc --noEmit` passed; `pnpm test` passed 316 tests across 22 files (including nine new bulk safeguard tests); the isolated safe smoke passed 69 checks and confirmed its temporary jobs/users and drawing/RFI/sequence fixtures removed. No existing records were edited and the HMR server was not restarted. No browser click-through was performed.

## Privileges

| Action                                                                                             | Privilege                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| View                                                                                               | `project.view` (Full / Team Member tiers; not Logs-only)                                                                             |
| Sheets, start/discard revisions, submit, revise, hold, import                                      | `document.upload`                                                                                                                    |
| Sign off / undo sign-off / issue a revision, record GC/EOR approval, release a hold, delete sheets | `drawing.release` (office only: PM, superintendent and operations presets on a full seat; never Foreman or a Team Member/field seat) |
| Drawing sets, recording set issues                                                                 | `project.edit`                                                                                                                       |
| Renumber or delete a sheet already sent on a set issue                                             | `project.edit`                                                                                                                       |

## Deploying

Run `pnpm db:migrate` to create the four tables. Nothing existing is altered. Deleting a job deletes its
drawings; deleting an erection sequence unlinks its sheets.

## End-to-end check

`DATABASE_URL=mysql://… npx tsx scripts/drawings-e2e.ts` against an empty, migrated **throwaway** database (it
loads demo data and creates test users). For a MariaDB stand-in, run `scripts/drawings-e2e.mariadb.ts` instead:
MariaDB returns JSON columns as text, and `scripts/mariadb-json-shim.ts` makes them come back parsed as MySQL does.

**Do not run that throwaway script against the shared managed database.** `pnpm exec tsx scripts/drawings-safe-smoke.ts --run` instead creates dedicated temporary jobs/users, never loads demo data or edits an existing job, and cleans its fixtures by exact ID. It requires an existing active administrator. Its small verification PDF exercises durable upload/download; removing its record does not physically delete the stored object.

## Release-control safeguards

- Approval and revise/resubmit requests supply `expectedRevisionId`, the database ID of the issued revision the user actually reviewed. The server rejects missing or stale IDs with CONFLICT before changing status.
- Drawing write transactions serialize on the owning project and use current locking reads for sheet/revision data and recorded issue evidence. Set issue snapshots and their insertion are atomic.
- An RFI referenced by an active drawing hold cannot be deleted. A missing or invalid referenced RFI fails closed instead of releasing the drawing; properly closed RFIs still permit release.
- Issued-sheet renumber/delete protection is checked under the same transaction locks.
- The server rejects `For fabrication` as a set issue purpose in this erection-only app.

## Verification (2026-11-05)

The four drawing tables were created by the checked-in migration. 28 isolated caller checks passed, including upload/download bytes, access-tier checks, review/hold transitions, stale approval rejection, one-winner double issue, and cleanup of dedicated fixtures. Focused managed-database races also verified consistent set snapshots. No existing job records were edited, and no demo data was loaded. The pre-Drawings source archive and Git revision f1fe7ba remain available for rollback.

Final integrated checks: `pnpm check` passed; `pnpm test` passed 93 tests across 8 files; `pnpm build` passed. Server health and route manifest passed. A browser click-through was not performed.
