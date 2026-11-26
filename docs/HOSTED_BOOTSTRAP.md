# Hosted bootstrap (shared hosting from settings alone)

For a container host such as Railway, where there is no operator shell. With the settings below, the container creates its first company on boot: the company's own database schema, a database account limited to that schema, a session secret, and the private registry entry. It then applies migrations and starts the server in shared-hosting mode. Later boots reuse what exists.

Use this for a pilot or a single operator-owned server. `scripts/provision-company.ts` (see `COMPANY_PROVISIONING.md`) remains available when you want its change-control records.

## Settings

| Setting                        | Value                                                                                    | Secret |
| ------------------------------ | ---------------------------------------------------------------------------------------- | ------ |
| `SHARED_HOSTING`               | `true`                                                                                   | No     |
| `BOOTSTRAP_COMPANY_ID`         | Short lowercase name, for example `pilot`                                                | No     |
| `BOOTSTRAP_HOST`               | The public hostname people will open, without `https://`                                 | No     |
| `BOOTSTRAP_ADMIN_DATABASE_URL` | A MySQL 8 URL that may create schemas and accounts. Needed only until the company exists | Yes    |
| `OIDC_ISSUER`                  | Sign-in provider issuer URL                                                              | No     |
| `OIDC_CLIENT_ID`               | Sign-in provider client ID                                                               | No     |
| `OIDC_CLIENT_SECRET`           | Sign-in provider client secret                                                           | Yes    |
| `BOOTSTRAP_ADMIN_EMAIL`        | Address of the person who becomes the first administrator                                | No     |

A persistent volume must be mounted at `/data` (or at `LOCAL_DATA_DIR`). `LOCAL_MODE`, `DATABASE_URL`, `PUBLIC_ORIGIN` and `SETUP_TOKEN` are not used in this mode; the start script forces `LOCAL_MODE=false`.

At the sign-in provider, register the redirect URI `https://<BOOTSTRAP_HOST>/api/oidc/callback`. See `SIGN_IN_PROVIDER.md`.

## What it creates

- Schema and account `sbp<company id>` (letters and digits only), with all privileges on that schema and nothing else. The password is generated and never shown.
- `APP_ID` and a 64-character `SESSION_SECRET` for the company.
- The registry at `/data/private/tenants.json`, readable only by the service user (mode 0600). It holds the generated database password and session secret, so the volume is sensitive: back it up privately and never copy it into source control.
- Company files under `/data/companies/<company id>`.

Changing `BOOTSTRAP_HOST`, the `OIDC_*` values or `BOOTSTRAP_ADMIN_EMAIL` and redeploying updates the registry. The database, its password and the session secret are kept. If the registry file is lost while the database remains, the next boot resets that account's password and writes a new registry; existing sessions end, data is kept.

## First administrator

A new company has no members, and signing in never creates one. `BOOTSTRAP_ADMIN_EMAIL` is the single exception: the first person who signs in through the provider with that address, **marked verified by the provider**, becomes the administrator. It works once. As soon as the company has an administrator the setting does nothing, and removing it withdraws the claim. The grant is recorded in `tenant_membership_audit` with operator `hosted-bootstrap`.

Use an address only you control, at a provider that verifies email ownership. After you are in, invite everyone else from Getting Started.

## Limits to know

- The automatic off-site backup before migrations covers single-company mode only. In this mode, back up the database with your host's tools before a deploy that changes the schema.
- One company per boot is created. To add another, change `BOOTSTRAP_COMPANY_ID` and `BOOTSTRAP_HOST` and redeploy (the first company stays registered), or use the offline provisioning script.
- The service must run a single replica (in-memory sign-in limits, disk storage on the volume).

## Verified

Run against MySQL 8.0 in development: first boot created the schema, restricted account and registry and applied all migrations; the server started and passed its shared-hosting startup checks; an unknown hostname returned 421; a repeat boot kept the password and session secret; the first-administrator claim granted exactly one of two simultaneous attempts and refused wrong, unverified and later attempts. Not verified here: a live sign-in through a real provider, and behavior on Railway itself.

## Use an explicit hostname for `BOOTSTRAP_HOST`

Set `BOOTSTRAP_HOST` to a literal hostname, for example `pilot.example.com` or the service's
`*.up.railway.app` address. Do not set it to Railway's `${{RAILWAY_PUBLIC_DOMAIN}}` reference: once a
wildcard custom domain is added to the service, that reference resolves to `*.example.com`, the
bootstrap refuses it ("Company hostnames must be explicit, unique and lowercase"), and the service
restarts in a loop until the variable is corrected.
