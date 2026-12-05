# Monitoring

Two things tell you the app is unhealthy before a customer does: error reports and the request log.

## Error reports (Sentry)

Off until `SENTRY_DSN` is set. With it set:

| Where the error happens                            | What is reported                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| An API request fails with a 5xx                    | The error, method, path, company and request ID                          |
| An app procedure fails with an internal error      | The error, procedure name, company, request ID and the user's numeric ID |
| Background work rejects with nobody listening      | The error, tagged `background`                                           |
| An exception nobody caught (the process restarts)  | The error, tagged `fatal`                                                |
| The browser: an uncaught error or a crashed screen | The error, page path and company                                         |

Refused, missing and invalid requests (4xx) are not reported: those are the caller's, not incidents.

**What is sent.** The error message and stack, route or procedure name, company ID, request ID and
the signed-in user's numeric ID. **What is not.** Request and response bodies, cookies, headers,
query strings, names, email addresses, local variable values. Session replay is off, and so is the
library's own tracing of requests, database queries and clicks (see Response times below for the
one timing this app sends itself). The code is `server/_core/monitoring.ts` and `client/src/lib/monitoring.ts`; both switch off
every automatic collection the library offers. An error _message_ can still quote a value (a database
error naming a column value, for example), so treat the Sentry project as holding customer data.

**Response times.** With `SENTRY_DSN` set, a sample of activity is also sent as timings, 1 in 20 by
default. `SENTRY_TRACES_SAMPLE_RATE` sets the share (0 to 1); `0` turns timings off and leaves error
reports on. Timings count against the Sentry plan's span quota.

| Timing         | What is sent                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| An API request | Method, route or procedure name, status, how long it took, company ID                                                     |
| A page load    | The screen (path with job and record numbers replaced by `:id`), time to first byte, DOM ready, loaded, and largest paint |

Nothing else is attached, and anything the library adds by itself is removed before sending
(`beforeSendSpan` in both files). In Sentry, open Explore > Traces and group by the name to see the
slow procedures and screens (p50, p95). This shows which procedure is slow, not which database query
inside it: query-level tracing is not installed, because it would collect query text.

**Setup**

1. Create a Sentry account and one project. Copy its DSN.
2. In Railway, on the web service, add the variable `SENTRY_DSN` with that value. Optional:
   `SENTRY_ENVIRONMENT` (defaults to `production`).
3. Deploy. The log shows `{"event":"monitoring_enabled"}` at start.
4. In Sentry, add an alert rule: "a new issue is created" and "an issue is seen more than N times in
   an hour", notify by email.

The browser part loads its reporting library only after the page is up, in its own file, so the first
load is not slower. On servers that send the page Content-Security-Policy, the policy allows posts to
the DSN's ingest host and no other outside host.

**Readable stack traces.** The server is built with a source map and started with
`--enable-source-maps`, so its stack traces name the original files and lines.

Browser stack traces show original files when these three Railway variables are set on the web
service (they are passed to the Docker build):

| Variable            | Value                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `SENTRY_AUTH_TOKEN` | A Sentry **organization token** (Settings > Developer Settings > Organization Tokens); it can only upload |
| `SENTRY_ORG`        | The organization slug from the Sentry address                                                             |
| `SENTRY_PROJECT`    | The project slug                                                                                          |

With them, each build makes source maps, uploads them to Sentry and deletes them before the files
are served, so the original source is never downloadable from the site. Without them, no maps are
made. A failed upload is logged in the build output and does not stop the deploy.

## Finding one failure

Every API response carries `X-Request-Id`. The same ID is on the Sentry event (`request_id` tag) and
on the request log line, so a customer's "it failed at 2:14" becomes one search.

## Request log

One line per API request:

```json
{
  "event": "request",
  "method": "POST",
  "path": "/api/trpc/sov.savePayApp",
  "status": 200,
  "ms": 84,
  "company": "fmsteel",
  "requestId": "…"
}
```

Paths only, never query strings or bodies. Health and readiness checks, pages and static files are
not logged. `status` 499 means the caller hung up before the answer was complete. `REQUEST_LOG=off`
turns the lines off.

In Railway's log explorer:

- Errors: `@event:request @status:>=500`
- Slow requests: `@event:request @ms:>2000`
- One company: `@event:request @company:fmsteel`

## Traffic report

The same requests are counted per company in five-minute windows: how many, how many failed (5xx),
how many were refused (4xx), and how long they took. Each app process adds its counts to the control
database about once a minute, so the report covers every process. Counts are kept five weeks.
Only the company, the outcome and the time are stored, never a path or a user.

In the Railway console of the web service:

```
node dist/control.js traffic        # last 24 hours
node dist/control.js traffic 1      # last hour
node dist/control.js traffic 168    # last week
```

One line per company and a total: requests, errors, error %, refused, average time, the time half of
requests came in under (p50), the time 95% came in under (p95), and the worst five minutes for
failures. Times are the upper edge of a band (50, 100, 250, 500, 1000, 2500, 5000 ms), so "p95 500"
means 95% took 500 ms or less.

What to look for: an error % above about 1, a p95 at 2500 or more, or a worst window where most
requests failed. Then use the request log queries above for that time to find the paths.

The numbers are a table in the console, not a chart. `REQUEST_LOG=off` does not stop the counting.

## Uptime

`.github/workflows/uptime.yml` asks `/api/ready` every 10 minutes and fails after three tries without
a ready answer. GitHub emails the repository owner about a failed run (GitHub > Settings >
Notifications > Actions). The address is `https://fmsteel.steelbuild-pro.com/api/ready` unless the
repository variable `UPTIME_URL` is set. Two limits: GitHub can start a scheduled run several minutes
late, and it pauses schedules in a repository with no commits for 60 days. A paid uptime monitor is
quicker and more exact; this one costs nothing and is on now.

What the check reads: point any other uptime monitor (Sentry has one; any other works) at a company address:
`https://<company>.<base domain>/api/ready`. It answers 200 when the registry database answers and
reports the worst backup state across companies; it answers 503 while shutting down.
`https://<platform address>/api/health` only proves the process is serving.
