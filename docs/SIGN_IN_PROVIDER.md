# Sign-in provider (OpenID Connect)

Shared hosting signs people in through a standard OpenID Connect provider. Any compliant provider works (WorkOS AuthKit, Auth0, Clerk, Microsoft Entra, Okta, Google); the provider is configuration, not code. Single-company deployments (`LOCAL_MODE=true`) keep the built-in password sign-in and are not affected.

The provider only proves who a person is. Company membership, roles, and the session cookie stay inside SteelBuild Pro. A person who signs in at the provider but has no active membership in that company gets a 403 and no session.

## What the provider handles

Password storage and reset, email verification, two-factor authentication, social sign-in, and enterprise SSO (SAML/OIDC to a customer's own identity system). None of these need code here.

## Configure a company

Add three values to the company's `env` in the private registry (`TENANTS_CONFIG_FILE`), alongside `APP_ID` and `SESSION_SECRET`:

| Key                  | Value                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `OIDC_ISSUER`        | The provider's issuer URL (HTTPS). `<issuer>/.well-known/openid-configuration` must load. |
| `OIDC_CLIENT_ID`     | Client ID of the application registered at the provider.                                  |
| `OIDC_CLIENT_SECRET` | That application's client secret. Must differ from `SESSION_SECRET`.                      |

At the provider, register this exact redirect URI for each company hostname:

```
https://<company-hostname>/api/oidc/callback
```

Request the `openid`, `profile` and `email` scopes. The application must be a confidential (server-side) client using the authorization code flow; PKCE (S256) is always sent.

`APP_ID` and `SESSION_SECRET` replace `MANUS_PROJECT_ID` and `MANUS_JWT_SECRET`. The old names are still read, so an existing registry keeps working, but a new company needs no `MANUS_*` values. Restart the server after editing the registry. See `tenants.example.json`.

## User IDs and the first administrator

A signed-in person's application ID is `oidc:<sub>`, where `<sub>` is the provider's subject for that user (for example `oidc:user_01ABC...`). A subject too long for the 64-character column is replaced by `oidc:` plus the first 59 hex characters of its SHA-256.

On a host with no operator shell, the hosted bootstrap creates the company and lets one operator-named, provider-verified address claim the first administrator seat; see [HOSTED_BOOTSTRAP.md](HOSTED_BOOTSTRAP.md). Otherwise:

Membership is never created by signing in. Provision the first administrator with `scripts/provision-tenant-member.ts`, giving the `oidc:<sub>` ID after verifying the person's identity; see `SHARED-AUTH-OPERATIONS.md`. After that, administrators invite teammates from Getting Started, and each invitation is claimed by signing in through the provider.

## How a sign-in runs

1. The browser opens `/api/auth/login`. The server creates a one-time state, nonce and PKCE verifier, stores them in an HttpOnly, Secure, host-only cookie (`__Host-oidc_tx`, 10 minutes), and redirects to the provider.
2. The provider returns the browser to `/api/oidc/callback` with a code.
3. The server checks the state against the cookie, exchanges the code (with the client secret and PKCE verifier) at the provider's token endpoint, and verifies the ID token's signature against the provider's published keys, plus issuer, audience, expiry and nonce. Only asymmetric signatures are accepted.
4. The server applies the same membership and invitation rules as before and issues a 30-day session bound to the company.

An email address is stored only when the provider marks it verified, and it is never used to match or create a member.

Code: `server/_core/oidc.ts`, routes in `server/_core/oauth.ts`. Tests: `server/_core/oidc.test.ts` (a stand-in provider with real signed tokens).

## Not verified here

The flow is tested against a stand-in provider, not a live one. Before admitting a company: register the redirect URI at the real provider, sign in end to end on the real hostname over TLS, and confirm a non-member is refused.
