# Documentation

Start with the eight guides in the first table. Everything else is reference for a specific task.
Build history, repair write-ups and old plans are in [archive/](archive/README.md); nothing there
describes the current product.

## Start here

| Topic              | Guide                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| Architecture       | [HANDOFF.md](HANDOFF.md): what the product is, how it is built, where things live                     |
| Company isolation  | [SHARED_HOSTING.md](SHARED_HOSTING.md): one database and one restricted account per company           |
| Provisioning       | [SELF_SERVE_SIGNUP.md](SELF_SERVE_SIGNUP.md) and [CONTROL_PLANE.md](CONTROL_PLANE.md)                 |
| Billing            | [BILLING.md](BILLING.md): plans, seat limits, Stripe                                                  |
| Backup and restore | [SHARED_BACKUP.md](SHARED_BACKUP.md)                                                                  |
| Sign-in            | [SIGN_IN_PROVIDER.md](SIGN_IN_PROVIDER.md) and [SHARED-AUTH-OPERATIONS.md](SHARED-AUTH-OPERATIONS.md) |
| Monitoring         | [MONITORING.md](MONITORING.md): error reports, request log, uptime check                              |
| Local setup        | [LOCAL_EDITION.md](LOCAL_EDITION.md), and the root [README](../README.md)                             |

For a buyer's first-round questions, start with [diligence/](diligence/README.md).

## Running the hosted service

| Task                                     | Guide                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Start a server from settings alone       | [HOSTED_BOOTSTRAP.md](HOSTED_BOOTSTRAP.md)                                                         |
| Where uploaded files live                | [FILE_STORAGE.md](FILE_STORAGE.md)                                                                 |
| More than one app process, no disk       | [SECOND_PROCESS.md](SECOND_PROCESS.md)                                                             |
| What happens when a process dies         | [REPLICA_FAILOVER.md](REPLICA_FAILOVER.md), [MULTI_PROCESS_RECOVERY.md](MULTI_PROCESS_RECOVERY.md) |
| Add a company by hand                    | [COMPANY_PROVISIONING.md](COMPANY_PROVISIONING.md)                                                 |
| Check a company before a schema change   | [SHARED_MIGRATION_PREFLIGHT.md](SHARED_MIGRATION_PREFLIGHT.md)                                     |
| Rows pointing at deleted rows            | [DATA_INTEGRITY.md](DATA_INTEGRITY.md)                                                             |
| Two people editing one record            | [CONCURRENT_EDITS.md](CONCURRENT_EDITS.md)                                                         |
| Move a self-hosted site in               | [MOVE_SELF_HOSTED.md](MOVE_SELF_HOSTED.md)                                                         |
| Outbound email                           | [EMAIL.md](EMAIL.md)                                                                               |
| The pilot's boundaries                   | [ISOLATED_PILOT.md](ISOLATED_PILOT.md)                                                             |
| One company per deployment (self-hosted) | [RAILWAY_SELF_HOSTED.md](RAILWAY_SELF_HOSTED.md)                                                   |

## Product areas

| Area                         | Guide                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Drawings                     | [DRAWINGS.md](DRAWINGS.md)                                                                                         |
| Assistant                    | [ASSISTANT.md](ASSISTANT.md)                                                                                       |
| Sequences and tasks          | [MOVE_AND_ASSIGN.md](MOVE_AND_ASSIGN.md)                                                                           |
| Release readiness (go/no-go) | [RELEASE_READINESS.md](RELEASE_READINESS.md)                                                                       |
| Daily production             | [PRODUCTION_BRIDGE.md](PRODUCTION_BRIDGE.md), [PRODUCTION_AND_OFFLINE_DESIGN.md](PRODUCTION_AND_OFFLINE_DESIGN.md) |
| Offline field work           | [OFFLINE_FIELD_WORK.md](OFFLINE_FIELD_WORK.md), [OFFLINE_SYNC_SERVER.md](OFFLINE_SYNC_SERVER.md)                   |
| Dark theme                   | [DARK_THEME.md](DARK_THEME.md)                                                                                     |
