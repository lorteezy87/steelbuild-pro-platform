# Offline new-company provisioning

This trusted-operator command creates an empty company. It is not an HTTP API or existing-data migration. Billing stays disabled. It never activates the registry, restarts processes, changes DNS/TLS/OAuth, or deletes resources.

## Prerequisites and private configuration

Use MySQL 8 and pinned dependencies. Supply `PROVISIONING_ADMIN_DATABASE_URL` privately through the environment, never arguments or a committed `.env`. It needs CREATE DATABASE, CREATE USER, schema migration privileges, authority to grant SELECT/INSERT/UPDATE/DELETE, and SELECT on mysql.user. Privileged and runtime host/port must be identical; aliases are rejected. Use a trusted network/local tunnel; this tool does not configure database transport security. Privileged credentials never enter the candidate registry.

Pre-create private parent directories outside source, web roots/aliases and all company storage. POSIX directories must be 0700 and files 0600. On Windows configure restrictive NTFS ACLs for operator/service identities first: Node mode bits do not enforce ACLs. Keep ancestors operator-controlled. `privatePathsVerified: true` attests that the operator checked deployment ACLs and web-server exposure. Symlinks/junctions and source/storage overlap are rejected. Never archive or commit real manifests, journals or registries.

Verify the initial admin's provider identity out of band and retain evidence. Email is display data, not proof. Supply real OAuth application/API/portal configuration; separately register callbacks before activation. `accountHost` must be the exact host/IP MySQL sees for the app; wildcards are rejected. Username is `ks` plus 1–29 alphanumerics; schema is alphanumeric only. IDs and hostnames must be fresh and never reused.

Save this example as an absolute private JSON file and replace every example value. Secrets are generated once into a private `.state.json` sidecar; do not supply a session secret/password. `operationId` is a unique 16–80 character alphanumeric/hyphen reference.

```json
{
  "version": 1,
  "operationId": "company-alpha-20261109-001",
  "privatePathsVerified": true,
  "operator": "operator-identity",
  "reason": "Approved onboarding OPS-123",
  "verificationReference": "Verified subject evidence OPS-123/identity",
  "tenant": {
    "id": "company-alpha",
    "hosts": ["alpha.example.com"],
    "storageRoot": "/private/company-volumes/alpha",
    "env": {
      "MANUS_PROJECT_ID": "actual-provider-app-id",
      "MANUS_OAUTH_API_URL": "https://actual-auth.example.com",
      "MANUS_OAUTH_PORTAL_URL": "https://actual-login.example.com"
    }
  },
  "database": {
    "host": "127.0.0.1",
    "port": 3306,
    "schema": "keystonealpha",
    "username": "ksalpha",
    "accountHost": "localhost"
  },
  "initialAdmin": {
    "openId": "verified-provider-subject",
    "name": "Company administrator"
  },
  "baseRegistry": "/private/operator/tenants.json",
  "candidateRegistry": "/private/operator/tenants-alpha-candidate.json"
}
```

Use `baseRegistry: null` for the first company. Otherwise supply the complete registry; entries are preserved and databases must be reachable for final validation. Windows paths must be absolute and JSON escaped. From repository root, with the privileged environment configured:

```text
pnpm exec tsx scripts/provision-company.ts --plan --manifest ABSOLUTE_PRIVATE_MANIFEST
pnpm exec tsx scripts/provision-company.ts --apply --manifest ABSOLUTE_PRIVATE_MANIFEST
```

Plan validates inputs, paths, migrations, connectivity and resource collisions. It acquires transient filesystem/MySQL locks, but creates no schema/account/storage/candidate/journal. It cannot prove future grants or deployment behavior. Apply fingerprints inputs/server UUID, creates the schema, applies migrations with per-statement checkpoints and Drizzle ledger, transactionally creates admin/audit, creates a DML-only account, creates private storage, validates actual runtime connections/grants, and atomically stages the merged candidate. Existing resources are never adopted. MySQL locks serialize server provisioning; manifest/candidate file locks prevent concurrent writers across endpoints. Retries do not re-grant membership or duplicate audit.

Output contains only status, company ID and activation:false. Errors omit raw SQL/driver/JSON details to protect secrets. Runtime accounts receive SELECT, INSERT, UPDATE, DELETE on their schema only, with no global privileges, roles, DDL or GRANT OPTION. Future migrations use separate operator credentials.

## Recovery and activation

Re-run identical inputs after completed checkpoints. Changed manifest, base contents, migrations or server UUID are rejected. Never delete the journal to retry: existing resources will cause refusal. Preserve the original base snapshot for resumed runs. If the live registry changes, review/merge the candidate against the latest registry under the deployment operator's change lock before activation. The supplied base is rechecked before staging; unrelated deployment processes are not locked.

Process death leaves `.lock` files. Confirm all owners stopped, inspect the PID in the manifest lock (PID alone is not proof), then remove only stale manifest/candidate `.lock` files. Never remove active locks. MySQL releases locks on disconnect.

Every mutation records `pending` before execution and `done` afterward. A crash between DDL commit and journal write is ambiguous: automatic replay/adoption is refused. Failed SQL also leaves pending. An operator must inspect the exact named migration/step and actual schema/account/grants/storage, retaining evidence in the change ticket. If the effect definitely did not occur, remove only pending from the private journal. If the exact effect definitely completed, append that step to done and remove pending. For initial-admin verify user and transactional audit together, including operationId; never reset a later revoked admin. For stage-registry compare the entire candidate and credentials against journal/base. With uncertainty or foreign modification, stop for manual incident recovery. No force/adopt/reset/drop option exists. Host filesystem power-loss durability (especially Windows) and backups remain operator responsibilities.

Privately review the candidate, DNS/TLS/Host routing, provider callback login, service-account file access, backups and shared startup validation. A separately authorized deployment procedure must activate/restart. Staging does not mean production-ready.

## Verification

`PROVISIONING_TEST_DATABASE_URL` (or `POSTING_TEST_MYSQL`) opts into real-MySQL tests only when exactly `mysql://root@127.0.0.1:33079`. This must be disposable isolated MySQL 8. Tests track random fixture names and remove only those fixture schemas/accounts/private directories afterward, checking names and directory containment before cleanup. The production command has no cleanup/delete path. Coverage includes plan/apply/retry, DML restriction, actual runtime bootstrap/onboarding, concurrency, foreign resources, registry merge, changed inputs, uncertain checkpoints and CLI secret suppression. Test root credentials are never production configuration.
