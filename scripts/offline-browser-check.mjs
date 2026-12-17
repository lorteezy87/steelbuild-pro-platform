import { chromium } from "playwright";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { spawn } from "node:child_process";

const config = JSON.parse(
  await readFile(process.argv[2] || "../round2-browser/fixture.json", "utf8")
);
assert.equal(config.origin, "http://localhost:3111");
assert.match(config.database, /^keystone_browser_test_\d+$/);
const evidence = path.resolve(process.argv[3] || "../round2-review");
await mkdir(path.join(evidence, "screenshots"), { recursive: true });
const results = [],
  errors = [];
let context, page;
let occupied = false;
try {
  await fetch(config.origin);
  occupied = true;
} catch {}
assert.equal(
  occupied,
  false,
  "Port 3111 must be free for this isolated fixture"
);
const server = spawn(process.execPath, ["dist/index.js"], {
  env: {
    ...process.env,
    DATABASE_URL: config.databaseUrl,
    LOCAL_MODE: "true",
    LOCAL_DATA_DIR: path.join(config.root, "local-data"),
    PORT: "3111",
    NODE_ENV: "production",
  },
  stdio: "ignore",
  windowsHide: true,
});
for (let attempt = 0; attempt < 100; attempt++) {
  try {
    await fetch(config.origin);
    break;
  } catch {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}
const db = await mysql.createConnection(config.databaseUrl);
const rows = async sql => (await db.query(sql))[0];
/** A report as someone who just opened it: every change names the revision it was based on. */
const seen = async id => ({
  id,
  expectedRevision: (
    await rows(`SELECT revision FROM daily_reports WHERE id=${Number(id)}`)
  )[0].revision,
});
const launch = async () => {
  context = await chromium.launchPersistentContext(
    path.join(config.root, "browser-profile"),
    { channel: "msedge", headless: true, viewport: { width: 390, height: 844 } }
  );
  page = context.pages()[0] || (await context.newPage());
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", dialog => dialog.accept());
  page.setDefaultTimeout(30000);
};
const record = (name, detail) => {
  results.push({ name, status: "passed", detail });
  console.log("PASS " + name);
};
const text = async () => page.locator("body").innerText();
const waitText = async value =>
  page.getByText(value, { exact: false }).first().waitFor();
const waitStatus = async value =>
  page
    .locator("button span")
    .filter({ hasText: new RegExp(`^${value}$`) })
    .first()
    .waitFor();
const unlock = async () => {
  await page.getByLabel("Account ID", { exact: true }).fill("1");
  await page
    .getByLabel("Local passphrase", { exact: true })
    .fill(config.passphrase);
  await page
    .getByRole("button", { name: "Unlock offline vault", exact: true })
    .click();
  await waitText("Unlocked account 1");
};
const api = () =>
  createTRPCProxyClient({
    links: [
      httpBatchLink({
        url: config.origin + "/api/trpc",
        transformer: superjson,
        fetch: async (url, init) => {
          const cookie = (await context.cookies())
            .map(c => `${c.name}=${c.value}`)
            .join("; ");
          return fetch(url, { ...init, headers: { ...init?.headers, cookie } });
        },
      }),
    ],
  });
try {
  await launch();
  const login = await context.request.post(config.origin + "/api/local/login", {
    data: {
      email: config.email,
      password: config.password,
      name: "Synthetic Field User",
    },
  });
  assert.equal(login.status(), 200, await login.text());
  await page.goto(config.origin + "/field-offline");
  await waitText("Field offline");
  assert.ok((await page.title()).length > 0);
  assert.equal(await page.locator("vite-error-overlay").count(), 0);
  await page
    .getByLabel("Local passphrase", { exact: true })
    .fill(config.passphrase);
  await page
    .getByRole("button", { name: "Create offline vault", exact: true })
    .click();
  await waitText("Unlocked account 1");
  await page
    .getByRole("button", { name: "Load available jobs", exact: true })
    .click();
  await page.getByLabel("Selected job", { exact: true }).selectOption("1");
  await page.getByRole("button", { name: "Cache job", exact: true }).click();
  await waitText("Job cached in encrypted local storage");
  await page.evaluate(() => navigator.serviceWorker.ready);
  record(
    "online enrollment and selected job cache",
    "Real authentication/API; mobile viewport; service worker installed"
  );

  await context.setOffline(true);
  await page
    .getByRole("button", { name: "New offline report", exact: true })
    .click();
  await page.getByLabel("Report date", { exact: true }).fill("2026-11-09");
  await page
    .getByLabel("Work performed", { exact: true })
    .fill("Offline field production retained after browser restart");
  await page.getByRole("button", { name: "Add crew", exact: true }).click();
  await page.getByLabel("Crew 1 person", { exact: true }).selectOption("1");
  await page.getByLabel("Crew 1 task", { exact: true }).selectOption("1");
  await page
    .getByLabel("Crew 1 straight time hours", { exact: true })
    .fill("8");
  await page
    .getByRole("button", { name: "Add production", exact: true })
    .click();
  await page.getByLabel("Production 1 task", { exact: true }).selectOption("1");
  await page.getByLabel("Production 1 tons", { exact: true }).fill("1.25");
  await page.getByLabel("Production 1 pieces", { exact: true }).fill("3");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6wAAAABJRU5ErkJggg==",
    "base64"
  );
  await page.getByLabel("Offline photos", { exact: true }).setInputFiles({
    name: "synthetic-field.png",
    mimeType: "image/png",
    buffer: png,
  });
  await waitText("Photos added to form");
  await page
    .getByRole("button", { name: "Queue for sync", exact: true })
    .click();
  await waitText("pending");
  await page.screenshot({
    path: path.join(evidence, "screenshots", "offline-pending-mobile.png"),
    fullPage: true,
  });
  await context.close();
  await launch();
  await context.setOffline(true);
  await page.goto(config.origin + "/field-offline");
  assert.ok(
    !(await text()).includes("Synthetic field job"),
    "Locked vault must not expose job data"
  );
  await unlock();
  await waitText("pending");
  await waitText("1 photos");
  record(
    "offline browser restart and encrypted unlock",
    "Queued fields, quantities and photo survived persistent browser close/reopen; locked page exposed no job data"
  );

  await context.setOffline(false);
  // Explicitly expire the session; work must remain until login.
  await context.clearCookies();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await waitText("Account session changed. Local vault locked");
  assert.equal((await rows("SELECT id FROM daily_reports")).length, 0);
  record(
    "expired authentication preserves queued work",
    "Offline restart expired session; sync rejected without losing queued content"
  );
  const relogin = await context.request.post(
    config.origin + "/api/local/login",
    { data: { email: config.email, password: config.password } }
  );
  assert.equal(relogin.status(), 200);
  await unlock();
  await waitStatus("pending");
  let dropped = false;
  await context.route("**/api/trpc/daily.save**", async route => {
    if (dropped) return route.continue();
    dropped = true;
    await route.fetch();
    await route.abort("failed");
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: "Sync pass finished" })
    .waitFor();
  await waitStatus("failed");
  assert.equal(dropped, true);
  assert.equal((await rows("SELECT id FROM daily_reports")).length, 1);
  await context.unroute("**/api/trpc/daily.save**");
  let photoDropped = false;
  let photoCommitted;
  const photoCommit = new Promise(resolve => {
    photoCommitted = resolve;
  });
  await context.route("**/api/trpc/daily.uploadPhoto**", async route => {
    if (photoDropped) return route.continue();
    photoDropped = true;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.abort("failed");
    photoCommitted();
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await Promise.race([
    photoCommit,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Photo retry was not reached")), 30000)
    ),
  ]);
  await waitStatus("failed");
  assert.equal((await rows("SELECT id FROM document_versions")).length, 1);
  await context.unroute("**/api/trpc/daily.uploadPhoto**");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await waitStatus("synced");
  const [report] = await rows("SELECT * FROM daily_reports");
  assert.equal((await rows("SELECT id FROM daily_reports")).length, 1);
  assert.equal((await rows("SELECT id FROM document_versions")).length, 1);
  assert.equal((await rows("SELECT * FROM daily_report_crew"))[0].stHours, 8);
  assert.equal(
    (await rows("SELECT * FROM daily_report_progress"))[0].tons,
    1.25
  );
  await page.screenshot({
    path: path.join(evidence, "screenshots", "offline-synced-mobile.png"),
    fullPage: true,
  });
  record(
    "lost acknowledgements for report and photo",
    "Server committed save and photo; browser separately lost both responses, retried same operations; one report and one photo persisted"
  );

  const client = api();
  const captureInput = {
    projectId: 1,
    reportId: report.id,
    taskId: 1,
    workDate: "2026-11-09",
    expectedRevision: report.revision,
    requestId: crypto.randomUUID(),
    pieces: [config.pieces[0]],
  };
  await client.production.capture.mutate(captureInput);
  await client.production.capture.mutate(captureInput);
  await client.daily.submit.mutate(await seen(report.id));
  await client.daily.approve.mutate({
    ...(await seen(report.id)),
    requestId: crypto.randomUUID(),
  });
  let [sequence] = await rows(
    "SELECT erectedTons,erectedPieces FROM tasks WHERE id=1"
  );
  assert.equal(sequence.erectedTons, 1.254);
  assert.equal(sequence.erectedPieces, 4);
  let financial = await client.financials.summary.query({ projectId: 1 });
  assert.equal(financial.actualErectedTons, 1.254);
  await client.daily.reopen.mutate({
    ...(await seen(report.id)),
    requestId: crypto.randomUUID(),
  });
  [sequence] = await rows(
    "SELECT erectedTons,erectedPieces FROM tasks WHERE id=1"
  );
  assert.equal(sequence.erectedTons, 0);
  assert.equal(sequence.erectedPieces, 0);
  await client.daily.submit.mutate(await seen(report.id));
  await client.daily.approve.mutate({
    ...(await seen(report.id)),
    requestId: crypto.randomUUID(),
  });
  assert.equal(
    (await rows("SELECT COUNT(*) n FROM production_events"))[0].n,
    1
  );
  financial = await client.financials.summary.query({ projectId: 1 });
  assert.equal(financial.actualErectedTons, 1.254);
  record(
    "authenticated piece-to-report lifecycle",
    "Real API/storage/auth: 8lb piece + manual1.25t ->1.254t/4pieces; duplicate capture, approval, reversal and reapproval reconcile"
  );
  await client.daily.reopen.mutate({
    ...(await seen(report.id)),
    requestId: crypto.randomUUID(),
  });

  await page.getByRole("button", { name: "Cache job", exact: true }).click();
  await waitText("Job cached in encrypted local storage");
  await page
    .getByRole("button", { name: new RegExp(`Cache report #${report.id} ·`) })
    .click();
  await page
    .getByLabel("Work performed", { exact: true })
    .fill("Retained local conflict text");
  await page
    .getByRole("button", { name: "Queue for sync", exact: true })
    .click();
  const current = await client.daily.get.query({ id: report.id });
  await client.daily.save.mutate({
    id: report.id,
    projectId: 1,
    reportDate: current.report.reportDate,
    foremanId: 1,
    workPerformed: "Concurrent server edit",
    crew: [],
    equipment: [],
    progress: [],
    expectedRevision: current.report.revision,
    operationId: crypto.randomUUID(),
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await waitStatus("conflict");
  assert.equal(
    (
      await rows(
        "SELECT workPerformed FROM daily_reports WHERE id=" + report.id
      )
    )[0].workPerformed,
    "Concurrent server edit"
  );
  await page.screenshot({
    path: path.join(evidence, "screenshots", "offline-conflict-mobile.png"),
    fullPage: true,
  });
  record(
    "conflict retains local work without overwriting server",
    "Server revision changed after caching; queued update rejected and retained"
  );

  await page
    .getByRole("button", { name: "Resolve using local fields", exact: true })
    .click();
  await waitText("New edit based on current server revision");
  await page
    .getByRole("button", { name: "Queue for sync", exact: true })
    .click();
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await page.getByText("Offline report · synced", { exact: true }).waitFor();
  assert.equal(
    (
      await rows(
        "SELECT workPerformed FROM daily_reports WHERE id=" + report.id
      )
    )[0].workPerformed,
    "Retained local conflict text"
  );
  record(
    "explicit conflict recovery",
    "User-confirmed local fields resubmitted against current revision with a fresh operation; server accepted"
  );

  await page
    .getByLabel("Work performed", { exact: true })
    .fill("Must not change approved report");
  await page
    .getByRole("button", { name: "Queue for sync", exact: true })
    .click();
  await client.daily.submit.mutate(await seen(report.id));
  await client.daily.approve.mutate({
    ...(await seen(report.id)),
    requestId: crypto.randomUUID(),
  });
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await waitStatus("conflict");
  const [approved] = await rows(
    "SELECT status,workPerformed FROM daily_reports WHERE id=" + report.id
  );
  assert.equal(approved.status, "approved");
  assert.equal(approved.workPerformed, "Retained local conflict text");
  record(
    "approved report rejects queued edit",
    "Queued work remains in conflict; approved report is unchanged"
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    ),
    "Mobile page must not overflow horizontally"
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: path.join(evidence, "screenshots", "offline-desktop.png"),
    fullPage: true,
  });

  assert.deepEqual(errors, [], "No unhandled app runtime errors");
  await writeFile(
    path.join(evidence, "BROWSER_RESULTS.json"),
    JSON.stringify(
      {
        origin: config.origin,
        browser: "Microsoft Edge headless",
        viewport: { width: 390, height: 844 },
        results,
        pageErrors: errors,
      },
      null,
      2
    )
  );
  console.log(
    JSON.stringify({ passed: results.length, pageErrors: errors.length })
  );
} catch (error) {
  if (page) {
    await page
      .screenshot({
        path: path.join(evidence, "screenshots", "browser-failure.png"),
        fullPage: true,
      })
      .catch(() => {});
    await writeFile(
      path.join(evidence, "browser-failure.txt"),
      await text().catch(() => "")
    );
  }
  await writeFile(
    path.join(evidence, "BROWSER_RESULTS.json"),
    JSON.stringify(
      { results, pageErrors: errors, failure: String(error) },
      null,
      2
    )
  );
  throw error;
} finally {
  await context?.close();
  await db.end();
  server.kill();
}
