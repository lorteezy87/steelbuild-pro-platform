# Company isolation on shared hosting

The supported design is **one application process serving multiple explicit company hostnames, with a dedicated MySQL schema/account and private filesystem root for each company**. This is shared application hosting, not separate application deployments and not workspace filtering. Every schema contains the complete business model, settings, branding, users/memberships, roles, API tokens, integrations, jobs and audit records. Numeric IDs can overlap safely because the database boundary is selected before routing and authorization.

## Authority and identity

The private operator registry maps an exact Host hostname to a company. Forwarded hosts, browser tenant IDs and query parameters cannot select an arbitrary database. Host selects a candidate boundary; it does not grant access. Signed sessions bind tenant ID, audience and issuer, use distinct company secrets, and are checked against that company's active user membership on every request. Customer administrators are administrators only inside that database. A provider identity may belong to more than one company, but must sign in separately at each origin. There is no cross-origin company switcher or shared session cookie.

There is no platform-operator or support impersonation HTTP endpoint. OWNER_OPEN_ID and synthetic platform cron identities do not bypass membership in shared mode. Operator provisioning is an explicit offline command with operator/reason/identity-verification reference and transactional audit; see SHARED-AUTH-OPERATIONS.md. Email matching never creates or links a login in shared mode. Company admins can use /getting-started and copy-link invitations with explicit claimed-identity approval; new tenant infrastructure and initial administrator still require operator provisioning. Never grant standing support membership merely to diagnose an issue; support access is disabled by default.

> Signups and billing: a server that takes self-serve signups or bills customers keeps its registry in a control database instead of the file described here. See [CONTROL_PLANE.md](CONTROL_PLANE.md), [SELF_SERVE_SIGNUP.md](SELF_SERVE_SIGNUP.md) and [BILLING.md](BILLING.md). The file-based registry below keeps working unchanged when `CONTROL_DATABASE_URL` is not set.

> Sign-in: new companies use a standard OpenID Connect provider configured with `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`, and the provider-neutral `APP_ID` and `SESSION_SECRET`. See [SIGN_IN_PROVIDER.md](SIGN_IN_PROVIDER.md). The `MANUS_*` names below are still accepted for existing registries.

## Configure a new shared host

1. Build the source using pinned pnpm 10.34.9. Shared mode refuses the Vite development server and local password authentication. Billing is disabled; this change adds no billing provider, prices or charges.
2. Provision one MySQL 8 schema per company with an **alphanumeric-only schema name**, e.g. `keystonealpha`. Underscores and percent signs are prohibited because database GRANT patterns can treat them as wildcards. Use a unique non-root account with privileges only on that schema, no global privileges, roles, or GRANT OPTION. Apply migrations 0000–0017 using a separately supplied explicit DATABASE_URL for each schema. The runtime does not run migrations or split existing data automatically.
3. Create one private absolute storage root per company, outside the application's static files and outside any web-server alias. Roots cannot overlap, nest or resolve to the same directory. Keep parent directories operator-controlled. Shared processes serving the same company need the same private durable volume; ephemeral independent container disks are not supported. Back up these volumes with their corresponding databases.
4. Copy tenants.example.json to an **absolute private path outside source, uploads and static directories**. Replace every placeholder, set real provider URLs/application IDs, distinct cryptographic session secrets, database account URLs and absolute paths for your OS. Do not put this real registry in an archive or version control. Registry changes require a process restart; there is no runtime customer registry editor.
5. Set `SHARED_HOSTING=true`, `LOCAL_MODE=false`, `NODE_ENV=production`, `TENANTS_CONFIG_FILE=/private/operator/tenants.json`, and PORT. Process-global DATABASE_URL, OWNER_OPEN_ID and Manus integration secrets are not shared-mode fallback credentials. Optional Manus integration values belong in each registry entry. Never substitute another company's API key. The authentication provider must have the correct HTTPS callback URI registered for each company: `https://alpha.example.com/api/oauth/callback`.
6. Put a TLS reverse proxy in front of the Node port, forwarding the original Host exactly, with one configured HTTPS hostname per company. Reject unknown hostnames at the edge too; keep Node inaccessible from the public network. Do not trust a customer-controlled X-Forwarded-Host, rewrite all hosts to one origin, or cache authenticated/API/file responses. Cookies are Secure, HttpOnly, host-only. State-changing browser requests with a foreign Origin are rejected. The app does not terminate TLS itself.
7. Provision verified provider IDs with the offline membership command after migration 0012. Then start `corepack pnpm start`. Startup checks registry separation, actual MySQL server/schema/account identities, SHOW GRANTS scope and the audit/history/onboarding migrations; it refuses broad grants and alias-based shared database accounts/schemas. No test root credentials belong in this configuration.

Use a MySQL migration account as narrowly scoped as possible. Runtime privileges can be reduced after migrations; no runtime global privilege or CREATE USER is needed. Each company pool allows five active connections and at most 100 waiting operations. Excess queued requests fail rather than growing memory without bound. Idle connections retire toward two after 60 seconds; connection establishment is limited to 10 seconds. This is not a transaction deadline. Reserve additional capacity for worker advisory-lock connections, migration/provisioning, monitoring and every application replica. A large fleet still requires measured capacity planning; see archive/CUSTOMER_LOAD_REPAIR.md.

### Connection capacity (check before adding companies)

Every company has its own pool in every app process, so the connections MySQL may be asked for grow as companies x replicas x pool size. Worst case = replicas x (companies x `TENANT_POOL_CONNECTIONS` + 4 control connections) + 10 kept free.

Run `node dist/control.js capacity [replicas]` (read-only; default 2 replicas). It reads `max_connections`, current and peak connections, and the company count, and prints OK, WATCH (70% or more at worst case) or OVER (exit code 1).

When it says WATCH, before adding companies do one of:
1. Raise MySQL `max_connections` (Railway MySQL service, then restart it in a quiet window). Check the server's memory first: each connection costs memory.
2. Lower `TENANT_POOL_CONNECTIONS` (1 to 20, default 5) in the web service's Variables. 2 or 3 is enough for a pilot company; requests queue for a free connection rather than fail, up to 100 waiting.

At MySQL's default limit of 151 with 2 replicas and pool size 5, 13 companies fit; at pool size 2, 33 fit.

## Files, caches and workers

Shared mode stores bytes under the selected private root, returns same-origin authenticated download URLs and authorizes DB file/project ownership before streaming. Old signed URLs and arbitrary external file URLs are not an authorization mechanism. Imported models use their authenticated model route, including deletion checks. Unsafe keys, traversal, filesystem symlinks/junctions and remote branding fallbacks are rejected. Drawings, photos/documents, receipts and branding remain company scoped.

AsyncLocalStorage carries the server-selected boundary through each request and awaited/deferred work. Database helpers fail closed without scope. Role, calendar, bootstrap and recovery caches are keyed by company. Scheduled sweeps enumerate registered companies; each gets its own database connection and advisory lock. API token hashes, webhook credentials, delivery retries, report schedules and notifications are stored in the company DB. No unverified inbound tenant webhook router is introduced.

Offline IndexedDB/service-worker storage remains isolated by browser origin and account. Each company must retain a stable distinct hostname. Do not reuse an old company's hostname for another company: offline caches and encrypted vaults may remain on devices. Revoked users cannot sync or download, but revocation cannot remotely erase a disconnected user's already-downloaded work. Company data recovery/export retention and managed-device policies remain operator responsibilities.

Access denials log company ID, server-generated request ID, status and route (without query parameters); keep centralized operator logs access-restricted. Audit operator membership changes in tenant_membership_audit and export/retain that history off-host if tamper resistance is required. Database administrators and process/OS administrators are trusted platform operators; this is not a sandbox against a compromised application process or host administrator.

## Existing data and release gates

Read SHARED_MIGRATION_PREFLIGHT.md before enabling shared mode for any existing company. Clone one verified company's complete data into its dedicated schema, preserve IDs/history, inventory and checksum every attachment, revoke old public URLs, and review all memberships/integrations. Do not point two registry entries at one legacy schema or assume a workspace identifies a tenant. No customer data has been migrated in this repair.

Local tests use real two-database HTTP requests, sessions, admin APIs, exports, private files and restricted SQL grants, plus real job-lock and membership-audit tests. They do not verify your live DNS/TLS, provider login/callback behavior, private-volume deployment, backup policy or legacy public-object revocation. Those deployment-specific checks are mandatory before admitting independent companies. Physical-phone offline trials, representative capacity/recovery tests and broader customer lifecycle work still precede broad sales. Billing stays disabled.
