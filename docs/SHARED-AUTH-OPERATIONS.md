# Shared-hosting identity operations

Each tenant has its own `users` membership table in its dedicated database. OAuth proves the provider identity; it never creates membership, links by email, or promotes the first user or `OWNER_OPEN_ID` in shared mode. Tenant admins can change roles only in their current database. A UI-created placeholder remains a non-login record until an explicit operator provisioning action creates a verified identity membership. Email is display metadata, not proof of identity.

Shared-hosting database schema names must contain only letters and digits. MySQL interprets underscores and percent signs as wildcards in schema-level grants; clone any existing schema whose name contains underscores into a new alphanumeric schema, update the private registry, and grant its dedicated account access only to that exact schema before enabling shared hosting.

Apply database migration `0012_tenant_membership_audit` to each tenant before provisioning. Configure the absolute registry path with `TENANTS_CONFIG_FILE`. Use the offline command from a trusted operator machine with access to the tenant registry and database credentials. Verify the stable `openId` with the identity provider through an independent, authenticated process first; do not accept an email address or an unverified ID supplied in a request. Record the verification ticket/reference. This command intentionally has no web endpoint.

```powershell
$env:SHARED_HOSTING = 'true'
npx tsx scripts/provision-tenant-member.ts --action grant --tenant alpha --open-id VERIFIED_PROVIDER_ID --role admin --operator 'Operator name' --reason 'Approved initial administrator' --verification 'Identity-verification ticket reference'
npx tsx scripts/provision-tenant-member.ts --action revoke --tenant alpha --open-id VERIFIED_PROVIDER_ID --operator 'Operator name' --reason 'Offboarding request reference' --verification 'Verified offboarding approval reference'
```

For regular users use `--role user`. Optional `--name` and `--email` provide display metadata. Grants are permanent explicit memberships; this command is **not** a temporary support-access mechanism. Platform operators and synthetic scheduled-task identities have no automatic tenant access. Temporary support impersonation is disabled; do not provision support identities through this command as a substitute for an expiring, customer-approved support workflow.

Every action records the operator, tenant, stable identity, reason, verification reference and before/after membership state in the tenant's `tenant_membership_audit` table in the same transaction as the change. Database grants should prevent the web application user from altering this audit table; use a separate offline operator credential for provisioning. Forward database audit records to your operator-controlled audit archive for tamper-resistant retention. Revocation disables membership and deletes its API tokens. Existing sessions fail membership checks while disabled. Re-enabling the same identity permits any still-unexpired session, so revoke/regrant is not a session-secret rotation procedure. If all previously issued sessions must remain invalid after a later regrant, rotate that tenant’s `MANUS_JWT_SECRET` and restart the shared process before regranting. This also signs out every other member of that tenant.

Sessions are signed using a distinct secret per tenant and bind the tenant ID in the payload and JWT audience. The active host must resolve to the same tenant before any authenticated access. Cookies are host-only, Secure and HttpOnly. OAuth callbacks require HTTPS and the current allowlisted tenant host. Only active, non-passive memberships authenticate. REST API tokens are looked up exclusively in the current tenant's database and recheck the active owner.

### Customer setup and invitations (migration 0014)

An operator must still provision each company hostname, isolated MySQL account/schema, storage root, tenant registry entry, OAuth application credentials and initial administrator using the provisioning CLI. Customer onboarding does not buy infrastructure, register domains, provision databases, or enable billing.

After the administrator signs in, `/getting-started` saves company name/timezone, links to first-job creation, creates job-scoped copy-link invitations, and tracks the first approved daily report. Billing stays disabled. Invitations require shared hosting; desktop-local accounts keep their existing local user administration.

Invitation links put a 256-bit random secret in the URL fragment. The browser removes the fragment and posts the secret to `onboarding.beginJoin`, which sets a Secure, HttpOnly, host-only cookie. Only its SHA-256 hash is stored in the tenant database. Secrets expire after 1–14 days, can be revoked before approval, and allow one claim. No invitation email is automatically sent.

The invitee completes OAuth. This records the provider's stable open ID, display name, and unverified email as a pending claim; it does not create membership or a normal login session. The administrator must independently confirm the intended person's stable identity and explicitly approve the claim. Approval creates one active non-admin member and one job-scoped preset assignment in the same transaction as its audit record. Email equality is never treated as identity verification. The invitee then signs in normally. Existing memberships must be managed through Users, not reactivated through invitations. Revoking an invitation does not revoke an already-approved membership; use Users to deactivate that member.

Both claims and approvals lock the invitation row, reject expiry/replay, and persist tenant-local audit evidence. Reviewer membership has only project view, daily-report approval, and log view on the invited job. User/license `full` is only the privilege ceiling; actual privileges remain constrained by the job-scoped preset. Operator/admin role edits can intentionally change those grants.
