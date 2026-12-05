/**
 * End-to-end check of the Google Calendar link, in a real browser against the built app and a real MySQL.
 * Google is a stand-in on this machine (sign-in, who is signed in, calendar, revoke), so the check proves
 * this app's side: what it asks for, what it writes, and that it stays inside a calendar of its own.
 *
 *   connect from Settings -> tick a job -> all-day entries in one new calendar -> a received load comes off
 *   -> disconnect removes the entries and ends the sign-in at Google
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-google.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;

const seen = [];
const signIns = [];
const revoked = [];
const calendars = new Map();
const events = new Map();
let nextId = 1;
const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = req =>
  new Promise(resolve => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString()));
  });
const standIn = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/authorize") {
    signIns.push(Object.fromEntries(url.searchParams));
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", "stand-in-code-0001");
    back.searchParams.set("state", url.searchParams.get("state"));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (url.pathname === "/token")
    return json(res, 200, {
      access_token: "stand-in-access",
      refresh_token: "stand-in-refresh",
      expires_in: 3600,
    });
  if (url.pathname === "/revoke") {
    revoked.push(new URLSearchParams(await readBody(req)).get("token"));
    return json(res, 200, {});
  }
  if (req.headers.authorization !== "Bearer stand-in-access")
    return json(res, 401, {});
  if (url.pathname === "/userinfo")
    return json(res, 200, { email: "pm@erector.example" });
  if (!url.pathname.startsWith("/calendar/v3")) return json(res, 404, {});
  const p = decodeURIComponent(url.pathname.slice("/calendar/v3".length));
  seen.push(`${req.method} ${p}`);
  const body = ["POST", "PATCH"].includes(req.method)
    ? JSON.parse((await readBody(req)) || "{}")
    : null;
  if (p === "/calendars" && req.method === "POST") {
    const id = `cal${nextId++}@group.calendar.google.com`;
    calendars.set(id, body.summary);
    return json(res, 200, { id });
  }
  const calendar = p.match(/^\/calendars\/([^/]+)$/);
  if (calendar && req.method === "GET")
    return calendars.has(calendar[1])
      ? json(res, 200, { id: calendar[1] })
      : json(res, 404, {});
  const inCalendar = p.match(/^\/calendars\/([^/]+)\/events$/);
  if (inCalendar && req.method === "POST") {
    const id = `ev${nextId++}`;
    events.set(id, { ...body, calendar: inCalendar[1] });
    return json(res, 200, { id });
  }
  const one = p.match(/^\/calendars\/([^/]+)\/events\/([^/]+)$/);
  if (one && req.method === "PATCH") {
    events.set(one[2], { ...events.get(one[2]), ...body });
    return json(res, 200, { id: one[2] });
  }
  if (one && req.method === "DELETE") {
    res.writeHead(events.delete(one[2]) ? 204 : 410);
    return res.end();
  }
  json(res, 404, {});
});
await new Promise(resolve => standIn.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${standIn.address().port}`;

const run = await startLocalApp("google", {
  env: origin => ({
    GOOGLE_CLIENT_ID: "stand-in-client",
    GOOGLE_CLIENT_SECRET: "stand-in-secret",
    GOOGLE_REDIRECT_URI: `${origin}/api/integrations/google/callback`,
    GOOGLE_TEST_BASE: base,
  }),
});
try {
  await run.check(async ({ page, api, q, ok, origin }) => {
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await api.projects.create.mutate({
      code: "26-502",
      name: "Calendar Check",
      startDate: today,
      template: "erection",
      sequenceCount: 1,
    });
    await q("UPDATE projects SET state='active'");
    const [{ id: jobId }] = await q("SELECT id FROM projects LIMIT 1");
    await api.deliveries.upsert.mutate({
      projectId: jobId,
      loadNumber: "7",
      description: "Roof framing",
      needDate: soon,
    });

    await page.goto(`${origin}/settings`);
    // Only what the server has settings for is offered.
    assert.equal(
      await page
        .getByRole("button", { name: "Connect to Microsoft 365" })
        .count(),
      0
    );
    await page
      .getByRole("button", { name: "Connect to Google Calendar" })
      .click();
    await page.getByText("Connected as pm@erector.example.").first().waitFor();
    assert.equal(new URL(page.url()).search, "");
    const asked = signIns[0];
    assert.equal(
      asked.scope,
      "openid email https://www.googleapis.com/auth/calendar.app.created"
    );
    assert.equal(asked.access_type, "offline");
    assert.equal(asked.code_challenge_method, "S256");
    ok("connecting asks Google only for a calendar of the app's own");

    const row = page.locator('[data-calendar-job="26-502"]');
    await row.getByRole("checkbox").click();
    await row.getByText(/^Updated /).waitFor();
    assert.deepEqual([...calendars.values()], ["SteelBuild Pro"]);
    const [calendarId] = [...calendars.keys()];
    const made = [...events.values()];
    const load = made.find(e => /Load 7 delivery/.test(e.summary));
    assert.ok(load, "the open delivery is on the calendar");
    assert.deepEqual(load.start, { date: soon });
    assert.equal(load.transparency, "transparent");
    assert.ok(made.every(e => e.calendar === calendarId && !e.attendees));
    ok(
      `ticking a job puts ${made.length} all-day entries in one new calendar, with nobody invited`
    );
    if (evidence)
      await page.screenshot({
        path: path.join(evidence, "google-calendar.png"),
      });

    await q("UPDATE deliveries SET status='received', receivedDate=?", [today]);
    await row.getByRole("button", { name: "Update now" }).click();
    await page
      .getByText(/Calendar updated: 0 added, 0 changed, 1 removed/)
      .waitFor();
    assert.ok(![...events.values()].some(e => /Load 7/.test(e.summary)));
    assert.equal(calendars.size, 1, "no second calendar is made");
    ok("a received load comes off the calendar");

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`${origin}/settings`);
    await page.locator('[data-calendar-job="26-502"]').waitFor();
    assert.ok(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= 375
    );
    await page.setViewportSize({ width: 1600, height: 1000 });
    ok("the calendar list fits a phone");

    await page
      .getByRole("button", { name: /^Disconnect/ })
      .first()
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /^Disconnect/ })
      .click();
    await page
      .getByRole("button", { name: "Connect to Google Calendar" })
      .waitFor();
    assert.equal(events.size, 0);
    assert.deepEqual(revoked, ["stand-in-refresh"]);
    assert.equal((await q("SELECT id FROM oauth_connections")).length, 0);
    assert.equal((await q("SELECT id FROM calendar_events")).length, 0);
    ok(
      "disconnecting removes the entries, ends the sign-in at Google and destroys the stored copy"
    );

    assert.ok(
      seen.every(s => /^(GET|POST|PATCH|DELETE) \/calendars(\/|$)/.test(s)),
      `only calendars were touched: ${seen.join(", ")}`
    );
    ok("nothing outside the app's own calendar was read or written");
  });
} finally {
  standIn.close();
}
