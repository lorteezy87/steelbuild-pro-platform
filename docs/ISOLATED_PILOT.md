> Historical separate-deployment fallback. The newer opt-in shared application isolation is documented in SHARED_HOSTING.md; its deployment gates must be completed before sharing a host.

# Isolated pilot deployment boundary

This repair does not implement company tenancy. Shared hosting of independent companies in one database/process is BLOCKED. Workspace and project roles are authorization scopes within one company, not tenant isolation.

Use exactly one company per database, server process, storage root/bucket, signing/session/API secrets and hostname. Give its database account access only to that company's database; do not reuse storage credentials across companies. Keep LOCAL_MODE loopback-only (its existing host/origin checks remain); a hostname requirement is not permission to expose local mode remotely. Hosted storage requires independent bucket/credential and access-policy review.

Before a pilot, review every global administrator, ownerOpenId, API token, company settings, report owner/recipient, workflow, webhook and backup destination. Administrators are globally privileged within that installation. Export/import and restore are company-wide operations; restore only to the matching isolated installation. Workers and notification credentials belong to that same company. Do not put a second company's data into a first company's database as a tenancy test.

## Required isolation acceptance matrix — NOT executed here

Run with two independently provisioned installations A and B using disposable fixtures, plus ordinary users assigned to two different projects inside A:

| Surface                                                                          | Required result                                                                           |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| A session/cookie/API token replayed to B                                         | Rejected; no B data returned or mutated                                                   |
| A project/document/drawing/receipt IDs guessed by an unauthorized A project user | Denied, including generic local storage URLs                                              |
| Model-import generic storage path and soft-deleted file                          | Unsigned generic path denied; authorized file route enforces deletion/access              |
| Company logo                                                                     | Active authenticated users in its own installation can load it                            |
| Webhook/report/digest recipient and scheduled execution                          | Only installation-local data and approved recipients/endpoints                            |
| A admin vs B API/DB/storage                                                      | No B access; separate credentials, secrets and networks verified                          |
| Backup/export/restore                                                            | Explicit company destination and no crossover                                             |
| Concurrent workers and crash/restart                                             | No overlapping normal executions; duplicate external delivery deduplicated by delivery ID |

No live two-company, database concurrency, network egress, restore or browser acceptance test was performed by this repair. The unit tests use mocks and are not evidence of deployed tenant isolation. Until this matrix and operational review pass, treat this as a local review candidate, not a shared SaaS release.
