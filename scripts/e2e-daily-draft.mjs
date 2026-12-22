/**
 * End-to-end check of the assistant's background chat and the AI daily report draft, in a real browser against
 * the built app and a real MySQL. The AI provider is a local stand-in, so no API key is used.
 *
 * Two app processes answer in turn behind one address, as on the live service: an answer started on one must be
 * readable from the other.
 *
 *   chat: ask -> the answer arrives by polling (the stand-in takes a few seconds, as a real turn does)
 *   daily: New report -> Draft from notes -> crew, equipment and progress lines filled; checks listed
 *     -> Save -> the saved report holds the lines and the photo -> nothing was submitted or approved
 *     -> Draft again on the saved report -> its attached photo is read
 *     -> Submit -> the draft is scored (hours and tons kept) -> the job's Daily reports page shows the rate
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-daily-draft.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { chromium } from "playwright";

const base = process.env.POSTING_TEST_MYSQL;
if (!base) {
  console.error(
    "Set POSTING_TEST_MYSQL to a MySQL server this check may create a database on."
  );
  process.exit(2);
}
const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (evidence) mkdirSync(evidence, { recursive: true });
const database = `sbp_e2e_daily_${Date.now()}`,
  port = 3660 + Math.floor(Math.random() * 240),
  aiPort = port + 1000,
  origin = `http://localhost:${port}`;
const work = mkdtempSync(path.join(tmpdir(), "sbp-daily-"));

// ---------- Stand-in AI provider ----------
const sent = [];
const fill = {
  workPerformed:
    "Set L2 columns C/3 to C/6 and bolted up sequence 3 (24 pcs, about 12 tons).",
  safetyNotes: "Toolbox talk: 100% tie-off above 15 ft.",
  delayNotes: "Grove on standby 2 hrs for wind 10:00-12:00. GC super notified.",
  weather: "Windy AM, clear PM",
  temperature: "64°F",
  crew: [
    { userId: 11, name: "Mike", stHours: 8, otHours: 2 },
    { userId: 12, name: "Dan", stHours: 8, otHours: 2 },
    { userId: null, name: "Jose", stHours: 8, otHours: 2 },
  ],
  equipment: [
    { equipmentId: 21, name: "Grove", operatingHours: 6, standbyHours: 2 },
  ],
  progress: [{ taskId: 31, name: "Seq 3", tons: 12, pieces: 24, note: "L2" }],
  questions: ["Jose is not in the roster. Is he a new hire or a sub?"],
};
const ai = createServer((req, res) => {
  let body = "";
  req.on("data", c => (body += c));
  req.on("end", () => {
    const parsed = JSON.parse(body);
    sent.push(parsed);
    res.setHeader("content-type", "application/json");
    const isDraft = parsed.tools?.some(t => t.name === "fill_daily_report");
    const answer = isDraft
      ? {
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: "fill_daily_report",
              input: fill,
            },
          ],
          stop_reason: "tool_use",
        }
      : {
          content: [{ type: "text", text: "Job 26-006 is on track." }],
          stop_reason: "end_turn",
        };
    // A turn that takes a few seconds proves the answer arrives by polling, not on the first request.
    setTimeout(
      () =>
        res.end(
          JSON.stringify({
            ...answer,
            usage: { input_tokens: 4000, output_tokens: 600 },
            model: "claude-sonnet-5-5",
          })
        ),
      isDraft ? 1500 : 4000
    );
  });
}).listen(aiPort);

const c = await mysql.createConnection(base);
await c.query(`CREATE DATABASE \`${database}\``);
await c.end();
const url = `${base}/${database}`;
const db = await mysql.createConnection(url);
await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
const appPorts = [port + 2000, port + 3000];
const startApp = appPort =>
  spawn(process.execPath, ["dist/index.js"], {
    env: {
      ...process.env,
      DATABASE_URL: url,
      LOCAL_MODE: "true",
      LOCAL_DATA_DIR: path.join(work, "data"),
      PORT: String(appPort),
      NODE_ENV: "production",
      ANTHROPIC_API_KEY: "stand-in",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${aiPort}`,
      ASSISTANT_USER_IDS: "1",
      ASSISTANT_WEB_SEARCH: "false",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
const answering = async appPort => {
  for (let n = 0; n < 200; n++) {
    try {
      return await fetch(`http://localhost:${appPort}`);
    } catch {
      await new Promise(r => setTimeout(r, 150));
    }
  }
  throw new Error(`The app did not start on port ${appPort}`);
};
const apps = [];
// The address the browser uses: each request goes to the next process.
let turn = 0;
const balancer = createServer((req, res) => {
  const upstream = httpRequest(
    {
      host: "127.0.0.1",
      port: appPorts[turn++ % appPorts.length],
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    r => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    }
  );
  upstream.on("error", () => res.destroy());
  req.pipe(upstream);
}).listen(port);
const q = async (sql, p = []) => (await db.query(sql, p))[0];
let failed = false;
let page;
const errors = [];
const ok = name => console.log(`ok  ${name}`);
const shot = async name =>
  evidence &&
  page.screenshot({
    path: path.join(evidence, `${name}.png`),
    fullPage: true,
  });
try {
  // One after the other: the first writes the session secret both use.
  for (const appPort of appPorts) {
    apps.push(startApp(appPort));
    await answering(appPort);
  }
  const context = await chromium.launchPersistentContext(path.join(work, "p"), {
    headless: true,
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
    viewport: { width: 1400, height: 1000 },
  });
  page = context.pages()[0];
  page.setDefaultTimeout(20000);
  page.on("pageerror", e => errors.push(e.message));
  await context.request.post(`${origin}/api/local/login`, {
    data: {
      email: "pm@example.invalid",
      password: randomBytes(24).toString("hex"),
      name: "Pat Manager",
    },
  });
  await q(
    "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(500,1,'26-006','CAMI','active')"
  );
  await q(
    "INSERT INTO job_roles(id,name) VALUES(3,'Ironworker foreman'),(4,'Connector')"
  );
  await q(
    "INSERT INTO users(id,openId,name,role,isActive,jobRoleId) VALUES(11,'u11','Mike Torres','user',1,3),(12,'u12','Dan Reyes','user',1,4)"
  );
  await q("INSERT INTO equipment(id,name) VALUES(21,'Grove RT890E')");
  await q(
    `INSERT INTO tasks(id,projectId,parentId,name,kind,isSummary,status,startDate,finishDate) VALUES
     (30,500,NULL,'Erection','task',1,'in_progress','2026-12-01','2026-12-31'),
     (31,500,30,'Seq 3 L2 columns + beams','sequence',0,'in_progress','2026-12-10','2026-12-18')`
  );

  // ---- Chat answers by polling ----
  await page.goto(`${origin}/jobs/500`);
  await page
    .getByRole("button", { name: /assistant/i })
    .first()
    .click();
  await page.getByLabel("Message the assistant").fill("How is 26-006?");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText(/Working on it/).waitFor();
  await page.getByText("Job 26-006 is on track.").waitFor();
  ok("a chat answer that takes several seconds arrives by polling");
  await page.keyboard.press("Escape");

  // ---- Daily report draft ----
  await page.goto(`${origin}/jobs/500/daily/new`);
  await page.getByText("Draft from notes").waitFor();
  await page
    .getByLabel("Today's notes")
    .fill(
      "Mike, Dan, Jose 10 hrs 2 OT. Set L2 cols C/3-C/6, bolted seq 3, 24 pcs ~12 tons. Grove 6 hrs, 2 standby wind. TBT tie-off."
    );
  // A real (tiny) PNG: the panel sends a shrunk copy to the AI and attaches the original on Save.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  );
  await page
    .getByLabel("Add site photos for the draft")
    .setInputFiles({ name: "L2-cols.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Remove L2-cols.png" }).waitFor();
  await page.getByRole("button", { name: "Draft the report" }).click();
  await page
    .getByText(/Filled in below: 2 crew, 1 equipment and 1 progress/)
    .waitFor();
  await page.getByText(/"Jose" matches no one in the roster/).waitFor();
  await page.getByText(/new hire or a sub/).waitFor();
  assert.equal(
    await page.getByLabel("Work performed").inputValue(),
    fill.workPerformed
  );
  assert.equal((await page.getByLabel("Weather").inputValue()) !== "", true);
  await shot("1-draft-filled");
  ok("the draft fills the form and lists what to check");

  const draftRequest = sent.find(s =>
    s.tools?.some(t => t.name === "fill_daily_report")
  );
  assert.equal(draftRequest.tool_choice, undefined);
  assert.match(draftRequest.messages[0].content[0].text, /Mike Torres/);
  assert.equal(
    draftRequest.messages[0].content.filter(b => b.type === "image").length,
    1
  );
  ok("the provider got the roster and was not forced to a tool");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Report saved.").waitFor();
  const [report] = await q(
    "SELECT id,status,workPerformed FROM daily_reports WHERE projectId=500"
  );
  assert.equal(report.status, "draft");
  assert.equal(report.workPerformed, fill.workPerformed);
  const crew = await q(
    "SELECT userId,stHours,otHours FROM daily_report_crew WHERE reportId=? ORDER BY userId",
    [report.id]
  );
  assert.deepEqual(
    crew.map(r => [r.userId, Number(r.stHours), Number(r.otHours)]),
    [
      [11, 8, 2],
      [12, 8, 2],
    ]
  );
  const prog = await q(
    "SELECT taskId,tons,pieces FROM daily_report_progress WHERE reportId=?",
    [report.id]
  );
  assert.deepEqual(
    prog.map(r => [r.taskId, Number(r.tons), r.pieces]),
    [[31, 12, 24]]
  );
  const [{ n: posted }] = await q("SELECT COUNT(*) n FROM time_entries");
  assert.equal(Number(posted), 0);
  ok("saved as a Draft with the drafted lines; nothing submitted or posted");

  const photos = await q(
    `SELECT v.fileName,v.mimeType,v.size FROM documents d JOIN document_versions v ON v.documentId=d.id
     WHERE d.entityType='dailyReport' AND d.entityId=? AND d.isDeleted=0`,
    [report.id]
  );
  assert.deepEqual(
    photos.map(r => [r.fileName, r.mimeType, Number(r.size)]),
    [["L2-cols.png", "image/png", png.length]]
  );
  ok("the photo added to the draft is attached to the saved report");

  // Drafting again on the saved report reads the attached photo without picking it again.
  const before = sent.length;
  await page.goto(`${origin}/jobs/500/daily/${report.id}`);
  await page.getByText("Draft from notes").waitFor();
  await page.getByRole("button", { name: "Draft the report" }).click();
  await page.getByText(/Filled in below/).waitFor();
  const again = sent
    .slice(before)
    .find(s => s.tools?.some(t => t.name === "fill_daily_report"));
  const img = again.messages[0].content.find(b => b.type === "image");
  assert.equal(img.source.data, png.toString("base64"));
  ok("a second draft on the saved report reads its attached photo");

  // Submitting compares the report with the draft it was filled from.
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.getByText("Report submitted for approval.").waitFor();
  const drafts = await q(
    "SELECT reportId,submittedAt,hoursKept,tonsKept,outcome FROM daily_ai_drafts WHERE projectId=500 ORDER BY id"
  );
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].reportId, report.id);
  const scored = drafts.filter(r => r.submittedAt);
  assert.equal(scored.length, 1, "only the latest linked draft is scored");
  assert.equal(scored[0].hoursKept, 1);
  assert.equal(scored[0].tonsKept, 1);
  assert.equal(scored[0].outcome.linesAdded, 0);
  ok("submit scores the draft: hours and tons kept as drafted");

  await page.goto(`${origin}/jobs/500/daily`);
  const tile = page
    .locator("div")
    .filter({ has: page.getByText("Hours kept as drafted", { exact: true }) })
    .last();
  await tile.getByText("100%").waitFor();
  await tile.getByText("1 of 1 submitted").waitFor();
  await shot("3-ai-draft-stats");
  ok("approvers see the share of drafts kept as drafted");

  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${origin}/jobs/500/daily/new`);
  await page.getByText("Draft from notes").waitFor();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  assert.equal(overflow, false, "no sideways scroll at 375px");
  await shot("2-phone");
  await page.goto(`${origin}/jobs/500/daily`);
  await page.getByText("Hours kept as drafted", { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    ),
    false,
    "AI draft figures fit at 375px"
  );
  await shot("4-phone-stats");
  ok("the panel and the AI draft figures fit a 375px phone screen");

  assert.deepEqual(errors, [], "no page errors");
  console.log(`\nAll steps passed. AI requests: ${sent.length}.`);
} catch (e) {
  failed = true;
  console.error(e);
  await shot("failure").catch(() => {});
} finally {
  for (const app of apps) app.kill();
  balancer.close();
  ai.close();
  await db.query(`DROP DATABASE \`${database}\``).catch(() => {});
  await db.end();
  process.exit(failed ? 1 : 0);
}
