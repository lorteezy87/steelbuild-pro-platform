# Microsoft 365 (OneDrive, Outlook mail, Outlook calendar)

Each person connects their own Microsoft account from **Settings > Microsoft 365**. After that:

| Where                                        | What it does                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Job > Documents > **Add from Microsoft 365** | Copy files from OneDrive into the open folder (25 MB per file, 20 at a time)                           |
| Same menu                                    | File an Outlook email on the job as a `.eml` under Correspondence, with its attachments as documents   |
| Settings > Microsoft 365 > Outlook calendar  | Tick a job: its open deliveries and schedule milestones go on the person's calendar as all-day entries |

## What it can and cannot do

Permissions asked for at sign-in: `offline_access User.Read Files.Read Mail.Read Calendars.ReadWrite`.

- **Files and mail are read-only.** The app has no permission to send mail, or to change, move or delete a
  file or a message. `providers.test.ts` asserts the permission list never grows to include them.
- **Reading is on request.** Nothing is read from a drive or a mailbox until the person opens the picker, and
  only what they pick is copied. Mail is not scanned, indexed or stored beyond the emails filed on a job.
- **Calendar entries live in a calendar of their own** named "SteelBuild Pro". Entries are all-day, marked
  free, with no reminder and no attendees. The person's other calendars are not read or changed.
- Calendar entries are refreshed about every four hours and on **Update now**. A received or cancelled load,
  or a finished milestone, comes off.

## Settings (server environment, not per company)

| Variable                  | Value                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `MICROSOFT_CLIENT_ID`     | Application (client) ID of the app registration                                                                        |
| `MICROSOFT_CLIENT_SECRET` | A client secret **value** from the registration. Paste it into the host's variables; never into chat, code or a ticket |
| `MICROSOFT_REDIRECT_URI`  | Optional. Defaults to `https://<PLATFORM_HOST>/api/integrations/microsoft/callback`                                    |

Without the first two the feature is off: no Settings panel and no menu on the Documents tab.

`MICROSOFT_TEST_BASE` exists only for `scripts/e2e-microsoft.mjs`. It is ignored unless `LOCAL_MODE=true`
(never set on the hosted service) and the address is plain `http://127.0.0.1` or `http://localhost`.

## Registering the app (once, in Microsoft Entra)

1. entra.microsoft.com > Applications > App registrations > **New registration**.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
3. Redirect URI: platform **Web**, `https://<PLATFORM_HOST>/api/integrations/microsoft/callback`.
4. API permissions > Microsoft Graph > **Delegated**: `offline_access`, `User.Read`, `Files.Read`, `Mail.Read`,
   `Calendars.ReadWrite`. No application permissions.
5. Certificates & secrets > **New client secret**. Note the expiry date: when it lapses, connecting stops
   working until a new secret is set on the server.
6. Set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` on the server and redeploy.

A customer's Microsoft 365 administrator may have to approve the app before their people can connect (the
sign-in page says "Need admin approval"). None of the permissions above require admin consent by default, but
a tenant can be set to require it for every app. Until the publisher is verified, Microsoft shows the app as
"unverified" on the consent page.

## How sign-in works

1. `connect.begin` stores a hashed one-time state and a sealed PKCE verifier for the signed-in person and
   returns Microsoft's sign-in address.
2. Microsoft returns the browser to the callback on the service's own address. That address stores nothing; it
   passes the browser to `https://<company>.<TENANT_BASE_DOMAIN>/connect/microsoft`. The company comes from the
   state and must be a plain company name, so the callback cannot send anyone to another site.
3. `connect.finish` checks the state belongs to the same signed-in person, is under ten minutes old and unused,
   exchanges the code with the verifier, and stores the tokens sealed (AES-256-GCM, the server's control key).

## What is stored

`oauth_connections` (sealed tokens and the account's email, per person), `calendar_subscriptions` (person,
job), `calendar_events` (which calendar entry belongs to which delivery or milestone). Copied files and filed
emails are ordinary job documents.

**Removal:** disconnecting deletes this app's calendar entries, then the stored sign-in. Documents already
filed stay: they are the job's records. Deleting a job takes its entries off every
subscriber's calendar first. If a person's sign-in had lapsed by then, their entries stay; they can delete the
"SteelBuild Pro" calendar in Outlook.

## Checks

`server/routers/microsoft.mysql.test.ts`, `server/services/connect/providers.test.ts`,
`shared/calendarFeed.test.ts`, and `scripts/e2e-microsoft.mjs` (browser, in CI).
