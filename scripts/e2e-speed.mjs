/**
 * Response-time limits, in a real browser against the built app and a real MySQL. A company with a
 * working set of jobs is created, then the screens people open all day are loaded and timed. The
 * check fails when a screen or a data call gets slower than its limit, so a slow query or a heavy
 * screen is caught in the change that caused it.
 *
 * Two numbers per screen, each the middle of three loads:
 *   ready     from asking for the page until its last data call has answered and it has gone quiet
 *   slowest   the slowest single data call the screen made, as the browser measured it
 *
 * The limits are in LIMITS below. They are loose on purpose (several times what the screens take on
 * a developer machine) because the machines that run this vary; they catch a screen that has become
 * two or three times slower, not one that is 10% slower. The table printed at the end, and
 * speed.json in the evidence folder, are the place to watch the trend.
 *
 * It also proves the page-speed report (client/src/lib/monitoring.ts): with monitoring switched on
 * for this run, one timing is sent for a page load, naming the screen without the job number.
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-speed.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const JOBS = 24;
const LIMITS = { readyMs: 3000, slowestCallMs: 1000 };
const INGEST = "https://o1.ingest.sentry.invalid";
const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
const median = list =>
  [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

const run = await startLocalApp("speed", {
  env: {
    // Monitoring on, every page load sampled, so the page-speed report can be seen leaving.
    SENTRY_DSN: `https://e2ekey@${new URL(INGEST).host}/1`,
    SENTRY_TRACES_SAMPLE_RATE: "1",
  },
});
await run.check(async ({ page, api, q, ok, origin }) => {
  const today = new Date().toISOString().slice(0, 10);
  for (let n = 1; n <= JOBS; n++)
    await api.projects.create.mutate({
      code: `26-${String(100 + n)}`,
      name: `Speed Check Job ${n}`,
      startDate: today,
      template: "erection",
      sequenceCount: 8,
    });
  await q("UPDATE projects SET state='active'");
  const [{ id: jobId }] = await q(
    "SELECT id FROM projects ORDER BY id LIMIT 1"
  );
  const [{ n: tasks }] = await q("SELECT COUNT(*) n FROM tasks");
  ok(
    `a company with ${JOBS} active jobs and ${tasks} schedule activities is in place`
  );

  // What the page-speed report sends, caught at the browser's edge (the address does not exist).
  const reports = [];
  await page.route(`${INGEST}/**`, async route => {
    reports.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, body: "{}" });
  });

  // Every data call the page makes, timed by the browser.
  let inFlight = 0,
    lastDone = 0,
    calls = [];
  page.on("request", r => {
    if (r.url().includes("/api/trpc/")) inFlight++;
  });
  const done = r => {
    if (!r.url().includes("/api/trpc/")) return;
    inFlight = Math.max(0, inFlight - 1);
    lastDone = Date.now();
    const t = r.timing();
    if (t.responseEnd > 0)
      calls.push({
        name: new URL(r.url()).pathname.replace("/api/trpc/", "").slice(0, 90),
        ms: Math.round(t.responseEnd - Math.max(0, t.requestStart)),
      });
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);

  async function load(url) {
    calls = [];
    inFlight = 0;
    const started = Date.now();
    lastDone = started;
    await page.goto(`${origin}${url}`, { waitUntil: "load" });
    lastDone = Math.max(lastDone, Date.now());
    // Ready when nothing is in flight and nothing new has started for 400 ms.
    const deadline = started + 30000;
    while (Date.now() < deadline) {
      if (inFlight === 0 && Date.now() - lastDone >= 400) break;
      await page.waitForTimeout(50);
    }
    assert.ok(Date.now() < deadline, `${url} never went quiet`);
    const slowest = calls.reduce((a, c) => (c.ms > a.ms ? c : a), {
      name: "-",
      ms: 0,
    });
    return { ready: lastDone - started, slowest, count: calls.length };
  }

  const screens = [
    ["Portfolio", "/"],
    ["Jobs list", "/jobs"],
    ["Job overview", `/jobs/${jobId}`],
    ["Job schedule", `/jobs/${jobId}/schedule`],
    ["Look-ahead", "/lookahead"],
    ["Crew hours", "/crew"],
    ["Weekly roster", "/crew/roster"],
    ["My work", "/my-work"],
  ];
  // One load first, uncounted: it fills the browser's cache the way a second visit of the day has.
  await load("/");
  const results = [];
  for (const [name, url] of screens) {
    const loads = [];
    for (let n = 0; n < 3; n++) loads.push(await load(url));
    const slowest = loads.map(l => l.slowest).sort((a, b) => a.ms - b.ms)[1];
    results.push({
      screen: name,
      url: url.replace(String(jobId), ":id"),
      readyMs: median(loads.map(l => l.ready)),
      slowestCallMs: slowest.ms,
      slowestCall: slowest.name,
      calls: loads[0].count,
    });
  }

  const pad = (value, n) => String(value).padEnd(n);
  console.log(
    `\n${pad("screen", 15)}${pad("ready ms", 10)}${pad("slowest call ms", 17)}${pad("calls", 7)}slowest call`
  );
  for (const r of results)
    console.log(
      `${pad(r.screen, 15)}${pad(r.readyMs, 10)}${pad(r.slowestCallMs, 17)}${pad(r.calls, 7)}${r.slowestCall}`
    );
  console.log(
    `limits: ready ${LIMITS.readyMs} ms, slowest call ${LIMITS.slowestCallMs} ms\n`
  );
  if (evidence)
    writeFileSync(
      path.join(evidence, "speed.json"),
      JSON.stringify(
        {
          at: new Date().toISOString(),
          jobs: JOBS,
          tasks,
          limits: LIMITS,
          results,
        },
        null,
        2
      )
    );

  for (const r of results)
    assert.ok(r.calls > 0, `${r.screen} made no data calls: it did not load`);
  ok(`${results.length} screens loaded three times each and were timed`);
  const slowScreens = results.filter(r => r.readyMs > LIMITS.readyMs);
  assert.deepEqual(
    slowScreens.map(r => `${r.screen} ${r.readyMs} ms`),
    [],
    `screens slower than ${LIMITS.readyMs} ms`
  );
  ok(`every screen is ready within ${LIMITS.readyMs} ms`);
  const slowCalls = results.filter(r => r.slowestCallMs > LIMITS.slowestCallMs);
  assert.deepEqual(
    slowCalls.map(r => `${r.screen}: ${r.slowestCall} ${r.slowestCallMs} ms`),
    [],
    `data calls slower than ${LIMITS.slowestCallMs} ms`
  );
  ok(`no data call takes longer than ${LIMITS.slowestCallMs} ms`);

  // The page-speed report: one timing for this page load, a few seconds after it settled.
  reports.length = 0;
  await page.goto(`${origin}/jobs/${jobId}/schedule`, { waitUntil: "load" });
  let timing = null;
  for (let n = 0; n < 150 && !timing; n++) {
    await page.waitForTimeout(100);
    timing = reports
      .flatMap(body => body.split("\n"))
      .flatMap(line => {
        try {
          const part = JSON.parse(line);
          return Array.isArray(part.items) ? part.items : [part];
        } catch {
          return [];
        }
      })
      .find(
        item =>
          item?.name === "/jobs/:id/schedule" ||
          item?.transaction === "/jobs/:id/schedule"
      );
  }
  assert.ok(timing, "no page-speed timing was sent for the page load");
  const text = JSON.stringify(timing);
  for (const key of ["page.ttfb_ms", "page.dom_ready_ms", "page.loaded_ms"])
    assert.ok(text.includes(key), `the timing has no ${key}`);
  assert.ok(
    !text.includes(`/jobs/${jobId}`),
    "the timing names the job number"
  );
  assert.ok(
    !/batch=|input=|pm@example/.test(text),
    "the timing carries request data"
  );
  const attributes = Object.keys(timing.attributes ?? {}).filter(
    key => !key.startsWith("sentry.") && !key.startsWith("page.")
  );
  assert.deepEqual(
    attributes,
    [],
    "the timing carries attributes this app did not set"
  );
  ok(
    "the page-speed report sends one timing per page load: the screen and four numbers, no job number or request data"
  );
});
