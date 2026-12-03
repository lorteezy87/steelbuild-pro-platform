# Procore (read-only)

Each person connects their own Procore sign-in. A job is linked to one Procore project, and its RFIs,
submittals and current drawing set are copied onto the job's **Procore** tab. Nothing is written to Procore:
`server/services/procore/client.ts` makes GET requests only, and a test asserts it.

## Settings (server environment, not per company)

| Variable                | Value                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `PROCORE_CLIENT_ID`     | From the Procore app's Credentials, for the environment in use                      |
| `PROCORE_CLIENT_SECRET` | Same place. Paste it into the host's variables; never into chat, code or a ticket   |
| `PROCORE_BASE_URL`      | `https://sandbox.procore.com` for testing, `https://api.procore.com` for production |
| `PROCORE_REDIRECT_URI`  | Optional. Defaults to `https://<PLATFORM_HOST>/api/integrations/procore/callback`   |

Without the first two the feature is off: no Settings panel and no job tab. Any other base URL is refused.
The redirect URI must be added to the Procore app's Credentials exactly as above.

## How sign-in works

1. `procore.begin` stores a hashed one-time state for the signed-in person and returns Procore's sign-in address.
2. Procore returns the browser to the callback on the service's own address. That address stores nothing; it
   passes the browser to `https://<company>.<TENANT_BASE_DOMAIN>/procore/connect`. The company comes from the
   state and must be a plain company name, so the callback cannot send anyone to another site.
3. `procore.finish` checks the state belongs to the same signed-in person, is under ten minutes old and has not
   been used, exchanges the code, and stores the tokens sealed (AES-256-GCM, the server's control key).

## What is stored

`procore_connections` (sealed tokens per person), `procore_links` (job to Procore project), `procore_records`
(number, title, status, due date, ball in court, revision, discipline, updated time). Question and answer text,
attachments and drawing files are not copied; the tab links to the record in Procore.

Records are read through the sign-in of the person who linked the job and are shown to everyone who can view
that job. Refresh runs on the button (once a minute at most) and every four hours.

**Removal:** unlinking a job, deleting a job, or a person disconnecting removes the copied records. Disconnect
also asks Procore to revoke the sign-in.

## The general contractor has to install the app

Confirmed in the sandbox on 2026-12-03: Procore answers 403 for a company's projects until that company's
administrator installs the app (Company Admin > App Management). A subcontractor's own sign-in is not enough.
The redirect address Procore must have on file is `https://<PLATFORM_HOST>/api/integrations/procore/callback`;
on the hosted service PLATFORM_HOST is `start.steelbuild-pro.com`.

## Import (no approval needed)

A job that is not linked can import an RFI or submittal log exported from Procore as CSV or Excel
(`shared/procoreImport.ts`). The file is read in the browser and only the mapped rows are sent. Headings are
matched by meaning and shown before saving. Each import replaces that kind for the job. Imported rows have no
link back to Procore. The heading lists were written from Procore's documented columns, not from a real
export: check them against the first real file.

## Verified against the Procore sandbox

Sign-in, company and project lists, linking, and drawing revisions (number, title, discipline, revision,
status). Not yet verified: RFI and submittal fields (the sandbox project had none) and the record links in
`procoreRecordUrl`.

## Who sees the copied records

Records are read with the Procore sign-in of the person who linked the job, then shown on the job. To keep
that from widening who sees the general contractor's records:

- Private RFIs and submittals stay out. The rule fails closed: an RFI or submittal is copied only when
  Procore says plainly that it is not private (`private: false`). Marked private, or sent without the flag,
  it is left out. If Procore ever sends a list with no flag at all, nothing of it is copied and the refresh
  says so. An item marked private after it was copied is removed on the next refresh, even when the list
  was too long to read in full.
- An exported log is read the same way, in the browser: a row is copied only when its Private column says
  No. A log exported without the Private column is refused, with the steps to add it in Procore. Private
  rows never leave the PM's machine, and the server drops any row not marked not private.
- The Procore tab, its records, and refresh, link, unlink and import are for administrators and people with
  Full access. Field sign-ins (Team Member, Timesheet Only) and Logs Only sign-ins do not see the tab, and
  the server refuses their requests.
- Refresh problems show Procore's own reason (sign-in expired, no access). Anything else is logged on the
  server and shown as a plain "try again" line.
