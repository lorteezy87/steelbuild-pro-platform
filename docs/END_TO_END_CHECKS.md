# End-to-end checks

What is exercised in a real browser, when, and what each check does and does not prove.

## On every push to main (GitHub Actions, `verify.yml`, job `mysql-regressions`)

Each check starts the built app (`pnpm build`) against a fresh MySQL
database, drives Chrome through the screens, reads the result back from the database, and removes
the database when it ends. A failure blocks the `ready` job, so Railway does not deploy it.

| Script                           | Path covered                                                                                                                                                                                                                                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/e2e-money-path.mjs`     | Daily report, approval, posting, pay application                                                                                                                                                                                                                                 |
| `scripts/e2e-crew.mjs`           | A week of crew hours on two jobs, history, 3-week manpower look-ahead                                                                                                                                                                                                            |
| `scripts/e2e-drawing-review.mjs` | Upload a drawing, start a review, background run, findings shown                                                                                                                                                                                                                 |
| `scripts/e2e-ifc-import.mjs`     | Model tab: upload an IFC, read and index it; a file that is not an IFC is refused                                                                                                                                                                                                |
| `scripts/e2e-documents.mjs`      | Document folders: create, nest, upload into a folder, move, rename, search across folders, remove a folder without losing its contents; fits a phone                                                                                                                             |
| `scripts/e2e-microsoft.mjs`      | Microsoft 365 link against a stand-in: connect, code used once, sign-in stored sealed, copy a OneDrive file into a folder, file an Outlook email with its attachment, job on the Outlook calendar, received load comes off, disconnect; nothing sent or changed in mail or files |
| `scripts/e2e-google.mjs`         | Google Calendar link against a stand-in: connect asking only for a calendar of the app's own, job entries in one new calendar, received load comes off, disconnect removes entries and ends the sign-in at Google                                                                |
| `scripts/e2e-ux.mjs`             | 37 screens at 375px and 1280px, light and dark, against `.ux-profile.md`: no sideways scroll, no text under 12px, AA contrast, every control labeled, every icon button named                                                                                                    |
| `scripts/e2e-guards.mjs`         | Hints show on hover and keyboard focus; leaving a lift plan with unsaved changes asks in the app's dialog (Back button and links); schedule tick boxes have a 44px tap area on a phone                                                                                           |
| `scripts/e2e-signup-billing.mjs` | Signup form, workspace and trial created, sign-in, first administrator, checkout, signed payment notice, paid plan, second checkout refused                                                                                                                                      |

Run one locally:

```
pnpm build
POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-ifc-import.mjs evidence
```

`E2E_BROWSER_CHANNEL=chrome` uses an installed Chrome instead of Playwright's download. A failing
run leaves a screenshot in the evidence folder; CI keeps it as the `e2e-evidence` artifact.

### Stand-ins, and what they mean

- **Drawing review:** the AI provider is a stand-in. The check proves upload, the background job,
  polling and display. It does not prove what a real model says about a real drawing.
- **Signup and billing:** Stripe and the sign-in provider are stand-ins run by the script on the
  same machine. Real: the built server in shared-hosting mode, HTTPS in the browser, secure cookies,
  the OpenID Connect exchange (PKCE, signed ID token, issuer and nonce checks), provisioning, and the
  signature check on the payment notice. Not proven: Stripe's own behaviour, the live price IDs,
  the live webhook secret, tax, the billing portal, or email verification (the check uses an access
  code). `node dist/control.js billing-check` covers the live Stripe settings.
- `STRIPE_API_BASE` exists only for this check. The server honours it only with a test-mode key and
  a loopback address (`server/billing/stripe.ts`, `stripeApiBase`); it cannot redirect live billing.

## Speed (same job, every push)

| Check                           | What it holds                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `scripts/check-bundle-size.mjs` | Gzip size of the first load, of each large on-demand library, and of any other script, against `scripts/bundle-limits.json` |
| `scripts/e2e-speed.mjs`         | A company with 24 jobs: eight everyday screens ready within 3 s, no data call over 1 s (middle of three loads)              |

The limits are loose because CI machines vary: they catch a screen that has become two or three
times slower. The table each run prints, and `speed.json` in the evidence, show the trend. When the
bundle limit trips, the output names the file that grew: load it on demand, drop it, or raise the
limit in the same change and say why. Neither check measures a phone on a weak signal or a
workspace with years of data.

## Every night (`nightly.yml`, 2:17 a.m. Arizona)

`scripts/nightly-live.mjs` looks at the deployed system as a visitor who has not signed in: front
door, www redirect, robots and sitemap, every sitemap page, legal pages, sign-in hand-off to the
provider, unsigned payment notice refused, rehearsal workspace ready with healthy backups, closed to
search engines and to signed-out requests, security headers, and the app loading in Chrome without
script errors or missing files. It is read-only: nothing is created and no form is submitted.

It also times the server's answer and both page loads from GitHub's machine and fails past the
limits at the top of the script (`SPEED`); the numbers are kept as `speed.json` in the
`nightly-evidence` artifact for 14 days.

It does not sign in, so it does not open jobs, drawings or billing on the live system. Doing that
would need a sign-in the workflow can use unattended; none exists, and none was added.

A failed nightly or a failed push emails the repository owner (GitHub notification settings).
Change the addresses with the repository variables `NIGHTLY_SITE` and `NIGHTLY_WORKSPACE`.

## Every 10 minutes (`uptime.yml`)

Asks the live workspace whether it is ready and whether backups are healthy.
