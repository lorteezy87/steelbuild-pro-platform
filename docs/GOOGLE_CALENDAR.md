# Google Calendar

Each person connects their own Google account from **Settings > Google Calendar**, then ticks the jobs to keep
on their calendar. A job's open deliveries and schedule milestones appear as all-day entries, refreshed about
every four hours and on **Update now**. A received or cancelled load, or a finished milestone, comes off.

Outlook calendar works the same way and is part of the Microsoft 365 link (`docs/MICROSOFT_365.md`). Both use
`server/services/calendar/sync.ts`; only the calls to the calendar service differ.

## What it can and cannot do

Permissions asked for at sign-in: `openid email https://www.googleapis.com/auth/calendar.app.created`.

- **`calendar.app.created` only.** The app can make calendars of its own and work in those. It cannot see or
  change the person's main calendar or any other calendar, and has no access to Gmail or Drive.
  `providers.test.ts` asserts the list.
- It makes one calendar named "SteelBuild Pro". Entries are all-day, shown as free, with no reminder and no
  guests.
- Google does not let this permission list calendars, so the id of the calendar the app made is kept with the
  connection (`oauth_connections.externalCalendarId`). If the person deletes that calendar, the next update
  makes it again.
- `email` is used once, to show which account is connected.

## Settings (server environment, not per company)

| Variable               | Value                                                                            |
| ---------------------- | -------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`     | OAuth client ID (type: Web application)                                          |
| `GOOGLE_CLIENT_SECRET` | Its client secret. Paste it into the host's variables; never into chat or code   |
| `GOOGLE_REDIRECT_URI`  | Optional. Defaults to `https://<PLATFORM_HOST>/api/integrations/google/callback` |

Without the first two the feature is off: no panel in Settings.

`GOOGLE_TEST_BASE` exists only for `scripts/e2e-google.mjs`. It is ignored unless `LOCAL_MODE=true` (never set
on the hosted service) and the address is plain `http://127.0.0.1` or `http://localhost`.

## Setting it up (once, in Google Cloud)

1. console.cloud.google.com > create a project > APIs & Services > **Enable APIs** > Google Calendar API.
2. **OAuth consent screen** (Google Auth Platform): user type **External**; app name, support email, and the
   app's home page and privacy policy addresses.
3. **Data access** > add the scope `.../auth/calendar.app.created` (plus `openid` and `email`).
4. **Clients** > Create client > **Web application**. Authorized redirect URI:
   `https://<PLATFORM_HOST>/api/integrations/google/callback`.
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the server and redeploy.
6. While the app is in **Testing**, only the test users listed on the consent screen can connect, and each
   sign-in lapses after seven days. Publish the app (**In production**) before customers use it. Google decides
   at that point whether the scope needs its verification review; the console states it on the Data access page.

## What is stored

`oauth_connections` (sealed tokens, the account's email, the id of the app's calendar), `calendar_subscriptions`
(person, job), `calendar_events` (which calendar entry belongs to which delivery or milestone).

**Removal:** turning a job off, losing access to a job, deleting a job, or disconnecting removes the app's
entries. Disconnecting also asks Google to end the sign-in, then destroys the stored copy. The empty
"SteelBuild Pro" calendar is left for the person to delete.

## Checks

`server/routers/google.mysql.test.ts`, `server/services/connect/providers.test.ts`, `shared/calendarFeed.test.ts`
and `scripts/e2e-google.mjs` (browser, in CI).
