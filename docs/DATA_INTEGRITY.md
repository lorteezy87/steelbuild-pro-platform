# Data integrity: links between tables

Counted Dec 5, 2026 from `server/integrity/relations.ts` and the schema: 103 of the 169 fixed links
are foreign keys. For the other 66, and the 6 links whose target depends on a type column, the
application code is what keeps links valid. This page covers the check that measures how well that
has held, the keys in place, and the path to the rest.

## The list of links

`server/integrity/relations.ts` lists every place one table points at another: 175 links across
the 102 tables (as of Dec 5, 2026) (for example `tasks.projectId` to `projects`). Columns whose target depends on a type
column in the same row (`role_assignments.scopeId`, `readiness_records.linkId`,
`time_entries.sourceId`) are listed once per type. Id-style columns that are not links to a row
(request ids, sign-in subjects, open-ended `entityId` columns) are listed separately with the
reason.

A test fails if a new id-style column is added to the schema without being put on one of the two
lists, so the list cannot fall behind the schema.

## The orphan check

```
node dist/control.js orphans            every company
node dist/control.js orphans <company>  one company
```

Read-only. For each link it counts the rows pointing at a row that does not exist, and shows up to
five of the missing ids. It exits with a failure code when any are found, so it can gate a deploy.
`linkRequired` says whether the column may be empty: an orphan in a required column cannot be fixed
by clearing the link; the row has to be re-pointed or removed.

## Foreign keys in place

The first group covers rows that belong entirely to one parent and mean nothing without it. Deleting
the parent deletes them (`ON DELETE CASCADE`), which is what the application code already did by
hand, children first. The database now also refuses a new row that points at a parent that is not
there.

| Rows                                                   | Belong to              |
| ------------------------------------------------------ | ---------------------- |
| `checklist_items`, `task_gates`, `sequence_releases`   | their task             |
| `task_gates`                                           | their readiness record |
| `sequence_releases`                                    | their job              |
| `drawing_revisions`, `drawing_marks`, `drawing_scales` | their drawing sheet    |
| `document_versions`                                    | their document         |
| `pay_app_lines`                                        | their pay application  |
| `calendar_exceptions`                                  | their calendar         |
| `role_privileges`                                      | their security role    |
| `model_import_elements`                                | their model import     |
| `wf_states`, `wf_transitions`, `wf_sla_policies`       | their log type         |
| `assistant_memory_links`                               | their memory           |
| `webhook_deliveries`                                   | their webhook          |
| `custom_field_values`                                  | their field definition |

The second group covers reference records: things other rows point at and that the application
never deletes (it switches them off with "active" instead). The database now refuses to delete one
while anything still uses it (`ON DELETE RESTRICT`).

| Reference record | Used by                                                              |
| ---------------- | -------------------------------------------------------------------- |
| Job role         | crew lines on daily reports, task assignments, people                |
| Time code        | time entries                                                         |
| Expense code     | expenses                                                             |
| Calendar         | jobs, people                                                         |
| Company          | contacts, deliveries (fabricator), equipment (vendor), job companies |
| Equipment        | daily report equipment, equipment bookings, task assignments         |

### The core tables (migration 0028)

Jobs, tasks, daily reports, postings and the money tables. Each link has the rule that matches what
the app already did, so nothing a user could do before is silently different, with one exception
noted below.

| Deleting this...        | ...is refused while these exist                                                                                                                     | ...removes these with it                | ...clears the link on these                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| Job                     | tasks, daily reports, time entries, expenses, pay applications, schedule of values lines, production events, report progress, deliveries, baselines |                                         |                                                                                   |
| Task                    | time entries, production events, report progress                                                                                                    | subtasks, dependency links, assignments | report crew lines, deliveries, drawing sheets, equipment bookings, workflow items |
| Daily report            | postings, production events                                                                                                                         | crew, equipment and progress lines      |                                                                                   |
| Schedule of values line | pay application lines                                                                                                                               |                                         |                                                                                   |
| Posting                 | the posting that reverses it                                                                                                                        |                                         |                                                                                   |
| Production event        | the progress line made from it                                                                                                                      |                                         |                                                                                   |
| Baseline                |                                                                                                                                                     |                                         | the job's active baseline                                                         |

"Refused" protects records that must not vanish. The app deletes a job's rows in an order these
rules accept, and still refuses a job with posted, production, model or invitation history before it
touches anything (`server/routers/projectDelete.mysql.test.ts` runs both against real MySQL).

The one change in behavior: a task with voided production contributions can no longer be deleted.
The voided rows are kept as a record and name the task. Before, the task could be deleted and the
record was left pointing at nothing. The app now says so in plain words instead.

Soft links to a task (a delivery's sequence, a drawing sheet's sequence, an equipment booking, a
workflow item) are cleared by the database when the task goes. Before, only the drawing sheet was
cleared and the others were left pointing at a missing task.

Locking: a row that points at a job or task takes a shared lock on that parent row while it is
written. The posting, production and offline-save tests that run competing writers against real
MySQL pass unchanged with these keys in place.

Backup, restore and import already switch foreign key checks off while they load a whole database,
so table order does not matter there.

### Everything else under a job (migration 0040)

The 31 remaining links from a row to its job: documents and folders, drawing sets, sheets, marks,
reviews and title blocks, model reads, jobs, imports and workspace history, comments, activity,
notes, workflow items, readiness records and gates, job companies, snapshots, invitations, lift plans,
equipment bookings, Procore links and records, and outside-calendar subscriptions and entries.

- Deleting a job is refused while any of them exist (`ON DELETE RESTRICT`), except an assistant
  memory, which outlives the job with its link cleared (`ON DELETE SET NULL`).
- The job delete already removed most of these first. It did not remove equipment bookings, lift
  plans or model imports, which were left pointing at a deleted job; it now removes them. (Calendar
  subscriptions and entries were already removed.) Its Procore
  cleanup also now runs inside the delete's transaction, so a delete that fails part-way keeps the
  job's Procore link.
- The migration first removes rows already left behind by a job deleted before this change (an
  assistant memory is unlinked instead). The app could not show those rows. Without this, a key could
  not be added and every company would fail to start. Run `node dist/control.js orphans` before
  deploying to see how many there are, and take a backup.

`server/routers/projectDelete.mysql.test.ts` covers the job delete with rows in all the new tables,
the database refusing a hand-run delete, and the migration's cleanup of left-behind rows.

Not yet covered (counted Dec 5, 2026):

- **People (39 links).** Nothing in the app deletes a person, so these would only guard against a
  hand-run delete. They are held back because most test fixtures write rows for a person id without
  creating the person.
- **Workflow, reports and drawing sets among themselves (26 links),** and a job's workspace.
- **Six links that depend on a type column** (`readiness_records.linkId`,
  `role_assignments.scopeId`, `time_entries.sourceId`). These cannot be foreign keys as they are.

## From here to the rest

1. Run the check on every company. Clean data means the link is ready.
2. For each link with orphans, decide per link: remove the orphan rows, re-point them, or clear the
   link. Take a backup first (`node dist/control.js backup <company>`).
3. Add foreign keys in small migrations, a group of related tables at a time, choosing for each what
   deleting the parent should do (refuse, delete the children, or clear the link).
4. Keep the check in the release routine until every link is a foreign key.

The open-ended `entityId` columns cannot become foreign keys as they are; they would need one
column per target table or a check in the application.
