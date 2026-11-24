# Customer onboarding browser verification

Run from the source repository root with the disposable MySQL server at `mysql://root@127.0.0.1:33079`, Microsoft Edge installed, and project dependencies installed:

```powershell
npm run build
$env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
node node_modules/tsx/dist/cli.mjs scripts/onboarding-browser-fixture.ts ../fresh-onboarding-fixture
node scripts/onboarding-browser-check.mjs ../fresh-onboarding-fixture/fixture.json ../round4-review
```

Use a new fixture directory each run. The fixture creates a fresh synthetic database; it never points at an existing company database. Port 3114 must be free. The check launches and stops its own production server. Private fixture credentials stay outside the source directory. Database teardown is left to disposal of the dedicated test server.

The check verifies company details and resume, job creation, daily report submission and approval, approved checklist state, billing disabled, mobile layout, scoped nonadministrator guidance, and public join missing/invalid/claimed presentations. It also exercises navigation from an already open join page to an invitation fragment, confirming the token is consumed and stripped.

Output: `ONBOARDING_BROWSER_RESULTS.json` and `screenshots/onboarding-*.png`. Latest verified run: seven checks passed with zero browser page errors. The first job and report lifecycle use real UI actions against the real local API and MySQL storage.

Limitations: live hosted OAuth is unavailable in this local run. The claimed-state URL is opened directly for presentation verification; it does not prove provider authentication. Backend invitation tests separately cover secure claim, explicit approval, role/job scope, expiry and revocation. Hosted invitation creation/copy/approval UI is not exercised in this local-mode browser run.
