# Data integrity: links between tables

The database schema declares no foreign keys. Nothing in the database itself stops a row from
pointing at a row that has been deleted; the application code is what keeps links valid today.
This page covers the check that measures how well that has held, and the path to real foreign keys.

## The list of links

`server/integrity/relations.ts` lists every place one table points at another: 151 links across
the 87 tables (for example `tasks.projectId` to `projects`). Columns whose target depends on a type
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

That is 34 of the 151 links (task assignments to companies was added with its foreign key). Backup, restore and import already switch foreign key checks off while
they load a whole database, so table order does not matter there.

Not yet covered, on purpose: links into `projects`, `users` and `tasks` from the busy tables (time
entries, daily reports, production events, postings). Those need a decision per link on what
deleting the parent should do, and a look at locking under load before they go in.

## From here to the rest

1. Run the check on every company. Clean data means the link is ready.
2. For each link with orphans, decide per link: remove the orphan rows, re-point them, or clear the
   link. Take a backup first (`node dist/control.js backup <company>`).
3. Add foreign keys in small migrations, a group of related tables at a time, choosing for each what
   deleting the parent should do (refuse, delete the children, or clear the link).
4. Keep the check in the release routine until every link is a foreign key.

The open-ended `entityId` columns cannot become foreign keys as they are; they would need one
column per target table or a check in the application.
