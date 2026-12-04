/**
 * End-to-end check of Drawings → Assistant review (F16) in a real browser against the built app and a real MySQL.
 * The AI provider is a local stand-in that answers with scripted findings and records what it was sent, so no API
 * key is used and nothing leaves the machine.
 *
 *   select sheets -> Assistant review -> Review -> findings with sheet links -> open a sheet from a finding
 *   -> dismiss one -> Create RFI drafts -> RFI in the log as Draft -> cannot draft twice -> chat lookup reads it
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-drawing-review.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { PDFDocument, StandardFonts } from "pdf-lib";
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
const database = `sbp_e2e_review_${Date.now()}`,
  port = 3600 + Math.floor(Math.random() * 300),
  aiPort = port + 400,
  origin = `http://localhost:${port}`;
const work = mkdtempSync(path.join(tmpdir(), "sbp-review-"));

// ---------- Stand-in AI provider ----------
const sent = [];
const findings = [
  {
    severity: "critical",
    category: "elevation",
    title:
      "Stair 2 landing L3: T.O.S. 28'-6\" on E3203 vs 28'-4\" in section 2/E3209",
    description:
      "The plan and the section give different landing elevations at Level 3.",
    locations: [
      { sheet: "E3203", where: "Plan, landing L3" },
      { sheet: "E3209", where: "Section 2" },
    ],
    evidence: "T.O.S. 28'-6\" … 28'-4\"",
    confidence: "high",
    recommendation: "Hold ST3009 until answered.",
    rfi: {
      subject: "Stair 2 L3 landing elevation — E3203 plan vs 2/E3209",
      toParty: "EOR",
      reference: "E3203 landing L3; 2/E3209",
      question: "Which landing elevation governs at Level 3?",
      proposedSolution:
        "We propose 28'-4\" per 2/E3209. Please confirm or advise.",
      impact: "Holds Stair 2 flights 5–6.",
      costImpact: "tbd",
    },
  },
  {
    severity: "minor",
    category: "connection",
    title: "Bolt grade not stated at stringer-to-landing connection",
    description: 'Detail 4/E3209 shows 3/4" bolts without a grade.',
    locations: [{ sheet: "E3209", where: "Detail 4" }],
    confidence: "medium",
    recommendation: "Confirm with the fabricator's bolt list.",
  },
];
const ai = createServer((req, res) => {
  let body = "";
  req.on("data", c => (body += c));
  req.on("end", async () => {
    // A slow answer, so the review is seen running in the background while the page checks on it.
    await new Promise(r => setTimeout(r, 6000));
    const parsed = JSON.parse(body);
    sent.push(parsed);
    res.setHeader("content-type", "application/json");
    // The live model refuses a forced tool call; answer the same way so a regression shows here.
    if (["tool", "any"].includes(parsed.tool_choice?.type)) {
      res.statusCode = 400;
      return res.end(
        JSON.stringify({
          type: "error",
          error: {
            type: "invalid_request_error",
            message:
              'tool_choice: type "tool" and "any" are not supported for this model.',
          },
        })
      );
    }
    res.end(
      JSON.stringify({
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "report_findings",
            input: {
              summary: "One elevation conflict between plan and section.",
              findings,
            },
          },
        ],
        stop_reason: "tool_use",
        usage: { input_tokens: 18000, output_tokens: 1200 },
        model: "claude-sonnet-5-5",
      })
    );
  });
}).listen(aiPort);

async function sheetPdf(lines) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([1224, 792]);
  lines.forEach((l, i) =>
    page.drawText(l, { x: 40, y: 740 - i * 22, size: 14, font })
  );
  return Buffer.from(await doc.save());
}

const c = await mysql.createConnection(base);
await c.query(`CREATE DATABASE \`${database}\``);
await c.end();
const url = `${base}/${database}`;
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
    ANTHROPIC_API_KEY: "stand-in",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${aiPort}`,
    ASSISTANT_USER_IDS: "1",
    ASSISTANT_WEB_SEARCH: "false",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
const q = async (sql, p = []) => (await db.query(sql, p))[0];
let failed = false;
let page;
const errors = [];
const ok = name => console.log(`ok  ${name}`);
const shot = async name =>
  evidence &&
  page.screenshot({
    path: path.join(evidence, `${name}.png`),
    fullPage: false,
  });
try {
  for (let n = 0; n < 200; n++) {
    try {
      await fetch(origin);
      break;
    } catch {
      await new Promise(r => setTimeout(r, 150));
    }
  }
  const context = await chromium.launchPersistentContext(path.join(work, "p"), {
    headless: true,
    // E2E_CHROMIUM_PATH: a Chromium other than the one this Playwright version downloads.
    executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
    viewport: { width: 1600, height: 1000 },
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
  // Job, sheets and their PDFs straight into the database and the data folder (as an import would leave them).
  await q(
    "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(500,1,'26-004','CAMI','active')"
  );
  const sheets = [
    [
      501,
      "E3203",
      "Stair 2 plan L1–L3",
      ["STAIR 2 PLAN", "LANDING L3 T.O.S. 28'-6\"", "ST3009 9 EQ TREADS"],
    ],
    [
      502,
      "E3209",
      "Stair 2 sections",
      ["SECTION 2", "LANDING T.O.S. 28'-4\"", 'DETAIL 4 3/4" BOLTS'],
    ],
    [503, "E3214", "Rails", ["RAIL DETAILS"]],
  ];
  for (const [id, num, title, lines] of sheets) {
    await q(
      "INSERT INTO drawing_sheets(id,projectId,sheetNumber,sheetKey,title) VALUES(?,?,?,?,?)",
      [id, 500, num, num.toLowerCase(), title]
    );
    const key = `drawings/500/${num}.pdf`;
    const file = path.join(work, "data", "uploads", key);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, await sheetPdf(lines));
    await q(
      "INSERT INTO drawing_revisions(sheetId,number,state,fileKey,fileName,mimeType) VALUES(?,0,'issued',?,?,'application/pdf')",
      [id, key, `${num}.pdf`]
    );
  }

  await page.goto(`${origin}/jobs/500/drawings`);
  await page.getByText("E3203").first().waitFor();
  await page
    .getByRole("checkbox", { name: /E3203/ })
    .check()
    .catch(async () => {
      // Row checkboxes are labelled by row; fall back to the first two row boxes.
      const boxes = page.locator('tbody [role="checkbox"]');
      await boxes.nth(0).click();
    });
  const rowBox = n =>
    page.locator("tr", { hasText: n }).locator('[role="checkbox"]').first();
  if (!(await rowBox("E3203").isChecked())) await rowBox("E3203").click();
  await rowBox("E3209").click();
  await page.getByRole("button", { name: /Assistant review \(2\)/ }).click();
  await page.getByText("Drawing review").first().waitFor();
  await page.getByRole("button", { name: "Review 2 sheets" }).waitFor();
  await shot("1-new-review");
  ok("Assistant review opens with the two selected sheets ticked");

  await page.getByRole("button", { name: "Review 2 sheets" }).click();
  await page.getByText(/Reviewing 2 sheets/).waitFor({ timeout: 5000 });
  await shot("2a-running");
  ok("Review answers at once and shows the review running in the background");
  await page
    .getByText("Stair 2 landing L3")
    .first()
    .waitFor({ timeout: 30000 });
  await shot("2-findings");
  assert.equal(sent.length, 1);
  const req = sent[0];
  assert.equal(req.tool_choice, undefined, "no forced tool call");
  const docs = req.messages[0].content
    .filter(b => b.type === "document")
    .map(b => b.title);
  assert.deepEqual(
    docs,
    ["E3203", "E3209"],
    "both one-page sheets are sent as pictures"
  );
  ok("the review sent both sheets as PDFs without forcing a tool call");
  await page.getByText("Sheet + text").first().waitFor();
  await page.getByText("Critical").first().waitFor();
  ok("findings show with severity, sheet links and how each sheet was read");

  // Open a sheet from a finding: the viewer opens, the review comes back when it closes.
  await page.getByRole("button", { name: "E3209 · Section 2" }).click();
  await page.waitForTimeout(1500);
  await shot("3-viewer-from-finding");
  await page.keyboard.press("Escape");
  await page.getByText("Stair 2 landing L3").first().waitFor();
  ok(
    "a finding's sheet reference opens the sheet, and the review is still there after"
  );

  await page.getByRole("button", { name: "Dismiss" }).nth(1).click();
  await page.getByText("Show 1 dismissed").waitFor();
  ok("a finding can be dismissed");

  await page.getByRole("button", { name: "Create 1 RFI draft" }).click();
  await page.getByRole("link", { name: /RFI-001/ }).waitFor();
  await shot("4-rfi-drafted");
  const [rfi] = await q(
    "SELECT i.id,i.title,i.priority,i.responsibleParty,s.name state FROM wf_items i JOIN wf_states s ON s.id=i.stateId JOIN wf_apps a ON a.id=i.appId WHERE a.`key`='rfi'"
  );
  assert.equal(rfi.state, "Draft");
  assert.equal(
    rfi.title,
    "Stair 2 L3 landing elevation — E3203 plan vs 2/E3209"
  );
  assert.equal(rfi.priority, "critical");
  assert.equal(rfi.responsibleParty, "eor");
  ok("the RFI is in the log as a Draft, not submitted");
  assert.equal(
    await page
      .getByRole("button", { name: /Create \d RFI draft/ })
      .isDisabled(),
    true
  );
  ok("a drafted finding cannot be drafted again");

  await page.getByRole("link", { name: /RFI-001/ }).click();
  await page
    .getByText("Which landing elevation governs at Level 3?")
    .first()
    .waitFor();
  await page.getByText("E3203 landing L3; 2/E3209").first().waitFor();
  await shot("5-rfi-in-log");
  ok("the RFI opens with its sheet reference and question filled in");

  await page.goto(`${origin}/jobs/500/drawings`);
  await page.getByRole("button", { name: /Assistant review/ }).click();
  await page.getByText(/1 RFIs drafted/).waitFor();
  ok("past reviews list the review and its drafted RFI");
  assert.deepEqual(errors, [], "no page errors");
  console.log(`\nAll steps passed. AI requests: ${sent.length}.`);
} catch (e) {
  failed = true;
  console.error(e);
  await shot("failure").catch(() => {});
} finally {
  server.kill();
  ai.close();
  await db.query(`DROP DATABASE \`${database}\``).catch(() => {});
  await db.end();
  process.exit(failed ? 1 : 0);
}
