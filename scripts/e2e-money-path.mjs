/**
 * End-to-end check of the money path in a real browser against the built app and a real MySQL:
 *
 *   daily report (crew hours + tons)  ->  submit  ->  approve and post  ->  time entries and
 *   erected tons on the task  ->  schedule of values  ->  pay application  ->  marked submitted
 *
 * The buttons that move money are pressed in the browser (Submit, Approve & post, New application,
 * Mark submitted). Typing the report lines and the pay application amounts goes through the same
 * API the screens call, to keep the check short and steady. What landed is then read back from the
 * database, not from the screen.
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-money-path.mjs [evidence-dir]
 *
 * Browser: the Playwright Chromium by default; E2E_BROWSER_CHANNEL=chrome uses an installed Chrome.
 * Leaves nothing behind: the database is dropped and the server stopped, pass or fail.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { chromium } from "playwright";
import superjson from "superjson";

const base = process.env.POSTING_TEST_MYSQL;
if (!base) {
  console.error(
    "Set POSTING_TEST_MYSQL to a MySQL server this check may create a database on."
  );
  process.exit(2);
}
const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const database = `sbp_e2e_money_${Date.now()}`;
const port = 3200 + Math.floor(Math.random() * 400);
const origin = `http://localhost:${port}`;
const work = mkdtempSync(path.join(tmpdir(), "sbp-e2e-"));
const steps = [];
const step = async (name, run) => {
  const started = Date.now();
  await run();
  steps.push(name);
  console.log(`ok  ${name} (${Date.now() - started} ms)`);
};

const setup = await mysql.createConnection(base);
await setup.query(`CREATE DATABASE \`${database}\``);
await setup.end();
const url = `${base.replace(/\/$/, "")}/${database}`;
const db = await mysql.createConnection(url);
await migrate(drizzle(db), { migrationsFolder: "./drizzle" });

const server = spawn(process.execPath, ["dist/index.js"], {
  env: {
    ...process.env,
    DATABASE_URL: url,
    LOCAL_MODE: "true",
    LOCAL_DATA_DIR: path.join(work, "data"),
    PORT: String(port),
    NODE_ENV: "production",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
const one = async (sql, params = []) => (await db.query(sql, params))[0][0];

let context;
let page;
let failed = null;
try {
  for (let n = 0; n < 200; n++) {
    try {
      await fetch(origin);
      break;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  context = await chromium.launchPersistentContext(path.join(work, "profile"), {
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    headless: true,
    viewport: { width: 1440, height: 1000 },
  });
  page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(30_000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  // A refused request is printed with the reason the server gave.
  page.on("response", async response => {
    if (response.status() < 400 || !response.url().includes("/api/trpc"))
      return;
    const body = await response.text().catch(() => "");
    console.error(`refused ${response.status()}: ${body.slice(0, 400)}`);
  });

  const api = createTRPCProxyClient({
    links: [
      httpBatchLink({
        url: `${origin}/api/trpc`,
        transformer: superjson,
        fetch: async (input, init) =>
          fetch(input, {
            ...init,
            headers: {
              ...init?.headers,
              cookie: (await context.cookies())
                .map(c => `${c.name}=${c.value}`)
                .join("; "),
            },
          }),
      }),
    ],
  });

  let jobId;
  let taskId;
  let me;
  const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10);

  await step(
    "first administrator signs in and creates a job with a schedule",
    async () => {
      const login = await context.request.post(`${origin}/api/local/login`, {
        data: {
          email: "pm@example.invalid",
          password: randomBytes(24).toString("hex"),
          name: "Synthetic PM",
        },
      });
      assert.equal(login.status(), 200, await login.text());
      me = (await api.auth.me.query()).id;
      const job = await api.projects.create.mutate({
        code: "E2E-1",
        name: "Money path",
        startDate: day,
        template: "erection",
        contractValue: 140000,
        sequenceCount: 2,
      });
      jobId = job.id;
      const { tasks } = await api.tasks.list.query({ projectId: jobId });
      const parents = new Set(tasks.map(t => t.parentId));
      // Tons are booked to an erection sequence with no rows under it.
      const leaf = tasks.find(t => !parents.has(t.id) && t.kind === "sequence");
      assert.ok(leaf, "the template gave no erection sequence to book to");
      taskId = leaf.id;
    }
  );

  let reportId;
  await step(
    "a draft daily report holds 10 crew hours and 3 tons",
    async () => {
      const saved = await api.daily.save.mutate({
        projectId: jobId,
        reportDate: day,
        foremanId: me,
        weather: "Clear",
        // A complete report: Submit lists blank work performed as something to fix first.
        workPerformed: "Set columns and beams on the first sequence",
        crew: [{ userId: me, taskId, stHours: 8, otHours: 2 }],
        equipment: [],
        progress: [{ taskId, tons: 3, pieces: 5 }],
      });
      reportId = saved.id;
      assert.equal(
        Number((await one("SELECT COUNT(*) n FROM time_entries")).n),
        0,
        "nothing posts from a draft"
      );
    }
  );

  await step(
    "browser: the register lists the draft and Submit sends it for approval",
    async () => {
      await page.goto(`${origin}/jobs/${jobId}/daily`);
      await page.getByText("Field report register").waitFor();
      await page
        .locator("tbody tr")
        .filter({ hasText: "Draft" })
        .first()
        .click();
      await page.getByRole("button", { name: "Submit", exact: true }).click();
      await page
        .getByRole("button", { name: "Approve", exact: true })
        .waitFor();
      assert.equal(
        (await one("SELECT status FROM daily_reports WHERE id=?", [reportId]))
          .status,
        "submitted"
      );
      assert.equal(
        Number((await one("SELECT COUNT(*) n FROM time_entries")).n),
        0,
        "nothing posts before approval"
      );
    }
  );

  await step(
    "browser: approval is refused while the hours would post at $0",
    async () => {
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Approve & post" }).click();
      await page
        .getByText(/No cost rate for Synthetic PM/)
        .first()
        .waitFor();
      assert.equal(
        (await one("SELECT status FROM daily_reports WHERE id=?", [reportId]))
          .status,
        "submitted"
      );
      assert.equal(
        Number((await one("SELECT COUNT(*) n FROM time_entries")).n),
        0
      );
      await api.admin.users.update.mutate({ id: me, costRate: 50 });
      await page.reload();
      await page
        .getByRole("button", { name: "Approve", exact: true })
        .waitFor();
    }
  );

  await step(
    "browser: Approve & post writes the time and the tons exactly once",
    async () => {
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Approve & post" }).click();
      await page.getByText(/Posted to time entries and sequences/).waitFor();
      assert.equal(
        (await one("SELECT status FROM daily_reports WHERE id=?", [reportId]))
          .status,
        "approved"
      );
      const time = await one(
        "SELECT COUNT(*) n, SUM(hours) hours FROM time_entries WHERE projectId=? AND taskId=?",
        [jobId, taskId]
      );
      assert.equal(Number(time.hours), 10, "8 straight + 2 overtime hours");
      assert.equal(
        Number(
          (await one("SELECT erectedTons t FROM tasks WHERE id=?", [taskId])).t
        ),
        3
      );
      assert.equal(
        Number(
          (
            await one(
              "SELECT COUNT(*) n FROM daily_report_postings WHERE reportId=? AND action='approve'",
              [reportId]
            )
          ).n
        ),
        1
      );
      // The same screen again must not post a second time.
      await page.reload();
      await page.getByText(/Posted to time entries and sequences/).waitFor();
      assert.equal(
        Number(
          (
            await one(
              "SELECT SUM(hours) hours FROM time_entries WHERE projectId=?",
              [jobId]
            )
          ).hours
        ),
        10
      );
    }
  );

  let appId;
  await step(
    "browser: a schedule of values and New application start pay application no. 1",
    async () => {
      await api.sov.addLines.mutate({
        projectId: jobId,
        section: "base",
        lines: [
          { description: "Structural steel erection", scheduledValue: 100000 },
          { description: "Metal deck", scheduledValue: 40000 },
        ],
      });
      await page.goto(`${origin}/jobs/${jobId}/financials`);
      await page.getByText("Structural steel erection").first().waitFor();
      await page.locator('input[type="date"]').last().fill(day);
      await page.getByRole("button", { name: "New application" }).click();
      for (let n = 0; n < 100 && !appId; n++) {
        appId = (
          await one("SELECT id FROM pay_apps WHERE projectId=?", [jobId])
        )?.id;
        if (!appId) await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(appId, "New application made no pay application");
    }
  );

  await step(
    "browser: Mark submitted locks the application at the amount due",
    async () => {
      const lines = (
        await db.query(
          "SELECT id, description FROM sov_lines WHERE projectId=? ORDER BY id",
          [jobId]
        )
      )[0];
      await api.sov.saveApp.mutate({
        payAppId: appId,
        stamp: (await api.sov.app.query({ payAppId: appId })).app.stamp,
        entries: [
          { sovLineId: lines[0].id, thisPeriod: 25000, stored: 0 },
          { sovLineId: lines[1].id, thisPeriod: 0, stored: 0 },
        ],
      });
      const before = await api.sov.app.query({ payAppId: appId });
      const retainage = Number(before.app.retainagePct ?? 0);
      const due = Math.round(25000 * (1 - retainage / 100) * 100) / 100;
      assert.equal(
        Number(before.sheet.summary.currentPaymentDue),
        due,
        "payment due is this period less retainage"
      );
      await page.goto(`${origin}/jobs/${jobId}/financials`);
      // The register shows the same amount due the server worked out.
      const row = page.locator("tr").filter({ hasText: "No. 1" });
      await row.getByText("$" + due.toLocaleString("en-US")).waitFor();
      await row.getByRole("button", { name: "Open", exact: true }).click();
      await page
        .getByRole("button", { name: "Mark submitted" })
        .first()
        .click();
      await page.getByRole("button", { name: "Mark submitted" }).last().click();
      for (let n = 0; n < 100; n++) {
        if (
          (await one("SELECT status FROM pay_apps WHERE id=?", [appId]))
            .status === "submitted"
        )
          break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(
        (await one("SELECT status FROM pay_apps WHERE id=?", [appId])).status,
        "submitted"
      );
      await assert.rejects(
        api.sov.app.query({ payAppId: appId }).then(({ app }) =>
          api.sov.saveApp.mutate({
            payAppId: appId,
            stamp: app.stamp,
            entries: [{ sovLineId: lines[0].id, thisPeriod: 99999, stored: 0 }],
          })
        ),
        /submitted/,
        "a submitted application must refuse changes"
      );
      assert.equal(
        Number(
          (await api.sov.app.query({ payAppId: appId })).sheet.summary
            .currentPaymentDue
        ),
        due
      );
    }
  );

  assert.deepEqual(pageErrors, [], "the pages threw script errors");
  console.log(`\nMoney path: ${steps.length} steps passed.`);
} catch (error) {
  failed = error;
  console.error(
    `\nFAILED after ${steps.length} step(s): ${steps.at(-1) ?? "(none)"}`
  );
  console.error(error);
  // Whatever the app told the user (toasts, alerts) usually names the reason.
  const said = page
    ? await page
        .locator("[data-sonner-toast], [role=alert]")
        .allInnerTexts()
        .catch(() => [])
    : [];
  if (said.length) console.error("On screen:", said.join(" | "));
  if (evidence && page)
    await page
      .screenshot({
        path: path.join(evidence, "money-path-failure.png"),
        fullPage: true,
      })
      .catch(() => undefined);
} finally {
  await context?.close().catch(() => undefined);
  server.kill();
  await db.end().catch(() => undefined);
  const cleanup = await mysql.createConnection(base);
  await cleanup.query(`DROP DATABASE IF EXISTS \`${database}\``);
  await cleanup.end();
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
