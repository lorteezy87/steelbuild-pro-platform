/**
 * End-to-end check of the drawing sheet viewer, in a real browser against the built app and a real
 * MySQL. Two one-page drawings are made here and uploaded; everything after that is done with the
 * pointer and keyboard, and what landed is read from the database.
 *
 *   open a sheet -> zoom, pan, fit -> search its text -> follow a callout to another sheet, back,
 *   forward -> draw markups that save as they are drawn, note, move, undo, redo, delete, copy, restyle
 *   and nudge them -> type on the sheet -> snap to the drawing -> change a markup before its first save
 *   has returned -> review status, table and CSV -> stamp -> scale and running lengths -> Ctrl+K ->
 *   PDF with markups -> a phone-sized window -> close
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-viewer.mjs [evidence-dir]
 *
 * Browser: the Playwright Chromium by default; E2E_BROWSER_CHANNEL=chrome uses an installed Chrome.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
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
const database = `sbp_e2e_viewer_${Date.now()}`,
  port = 3800 + Math.floor(Math.random() * 90),
  origin = `http://localhost:${port}`;
const work = mkdtempSync(path.join(tmpdir(), "sbp-viewer-"));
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
  },
  stdio: ["ignore", "ignore", "inherit"],
});
const q = async (sql, p = []) => (await db.query(sql, p))[0];
let failed = false;
let page;
let steps = 0;
const errors = [];
const ok = name => {
  steps++;
  console.log(`ok  ${name}`);
};
/** Waits until the database answers the way the check expects, then returns that answer. */
async function until(what, read, accept) {
  let last;
  for (let n = 0; n < 100; n++) {
    last = await read();
    if (accept(last)) return last;
    await new Promise(r => setTimeout(r, 200));
  }
  assert.fail(`${what}: still ${JSON.stringify(last)}`);
}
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
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    headless: true,
    viewport: { width: 1600, height: 1000 },
    acceptDownloads: true,
  });
  page = context.pages()[0];
  page.setDefaultTimeout(20000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", async r => {
    if (r.status() >= 400 && r.url().includes("/api/trpc"))
      console.error(
        "refused",
        r.status(),
        (await r.text().catch(() => "")).slice(0, 300)
      );
  });
  await context.request.post(`${origin}/api/local/login`, {
    data: {
      email: "pm@example.invalid",
      password: randomBytes(24).toString("hex"),
      name: "Pat Manager",
    },
  });
  const api = createTRPCProxyClient({
    links: [
      httpBatchLink({
        url: `${origin}/api/trpc`,
        transformer: superjson,
        fetch: async (i, init) =>
          fetch(i, {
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
  const today = new Date().toISOString().slice(0, 10);
  await api.projects.create.mutate({
    code: "25-301",
    name: "Harbor Point Office",
    startDate: today,
    template: "erection",
    sequenceCount: 1,
  });
  await q("UPDATE projects SET state='active'");
  const [{ id: projectId }] = await q("SELECT id FROM projects");
  /** A one-page drawing with real text, so links, search and measuring have something to work on. */
  async function sheetPdf(texts) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([792, 612]);
    p.drawRectangle({
      x: 20,
      y: 20,
      width: 752,
      height: 572,
      borderWidth: 1.5,
      borderColor: rgb(0, 0, 0),
    });
    for (const [text, x, y, size] of texts)
      p.drawText(text, { x, y, size, font });
    return Buffer.from(await doc.save()).toString("base64");
  }
  for (const [sheetNumber, title, texts] of [
    [
      "S-101",
      "Framing plan",
      [
        ["LEVEL 2 FRAMING PLAN", 60, 540, 18],
        ["ANCHOR BOLT LAYOUT AT GRID A", 80, 400, 12],
        ["SEE 3/S-201", 420, 300, 12],
        ["S-101", 700, 40, 14],
      ],
    ],
    [
      "S-201",
      "Connection details",
      [
        ["CONNECTION DETAILS", 60, 540, 18],
        ["3", 200, 300, 14],
        ["BASE PLATE DETAIL", 220, 300, 12],
        ["S-201", 700, 40, 14],
      ],
    ],
  ])
    await api.drawings.saveSheet.mutate({
      projectId,
      sheetNumber,
      title,
      file: {
        fileName: `${sheetNumber}.pdf`,
        mimeType: "application/pdf",
        base64: await sheetPdf(texts),
      },
    });
  const sheets = await q("SELECT id,sheetNumber FROM drawing_sheets");
  const s101 = sheets.find(s => s.sheetNumber === "S-101").id;
  const marks = () =>
    q(
      "SELECT id,kind,label,note,points,color,style,status,createdBy FROM drawing_marks WHERE sheetId=? AND deletedAt IS NULL ORDER BY id",
      [s101]
    );
  const scales = () =>
    q("SELECT label FROM drawing_scales WHERE sheetId=?", [s101]);

  await page.goto(`${origin}/jobs/${projectId}/drawings?view=${s101}`);
  const viewer = page.getByRole("dialog", { name: /^Drawing viewer/ });
  const on = name =>
    page.getByRole("dialog", { name: `Drawing viewer · ${name}` }).waitFor();
  await on("S-101");
  const drawing = viewer.getByLabel(/^Drawing\. Hold Space/);
  const stage = drawing.locator("div").first();
  await stage.waitFor({ state: "visible" });
  const tool = name => viewer.getByRole("button", { name, exact: true });
  const pct = viewer.locator('span[aria-live="polite"]').first();
  /** Waits for a piece of the screen to read the way the check expects. */
  async function reads(what, locator, want) {
    let last;
    for (let n = 0; n < 60; n++) {
      last = (await locator.textContent().catch(() => "")) ?? "";
      if (want.test(last)) return;
      await page.waitForTimeout(150);
    }
    assert.fail(`${what}: reads "${last}"`);
  }
  await reads("zoom after opening", pct, /^100%$/);
  ok("the viewer opens the sheet fitted to the window");

  const box = await drawing.boundingBox();
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  /** Presses at one point, moves in small steps and lets go, as a hand would. */
  async function pull(x0, y0, x1, y1) {
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let n = 1; n <= 10; n++)
      await page.mouse.move(
        x0 + ((x1 - x0) * n) / 10,
        y0 + ((y1 - y0) * n) / 10
      );
    await page.mouse.up();
  }
  const where = () => stage.evaluate(el => el.style.transform);

  // ---------- Zoom and pan ----------
  await tool("Zoom in (+)").click();
  await reads("zoom in", pct, /^125%$/);
  const before = await where();
  await page.keyboard.down("Space");
  await pull(cx, cy, cx + 90, cy + 50);
  await page.keyboard.up("Space");
  assert.notEqual(await where(), before, "Space and drag pans the sheet");
  const panned = await where();
  await tool("Pan (Shift+V)").click();
  await pull(cx, cy, cx - 60, cy);
  assert.notEqual(await where(), panned, "the Pan tool pans the sheet");
  await tool("Select (V)").click();
  await tool("Fit sheet (0)").click();
  await reads("fit", pct, /^100%$/);
  const fitted = await where();
  ok("zoom in, drag to pan and fit all move the sheet");

  // ---------- Search this sheet ----------
  const find = viewer.getByLabel("Search this sheet's text");
  await find.fill("anchor bolt");
  await find.press("Enter");
  await viewer.getByText("1/1", { exact: true }).waitFor();
  assert.notEqual(await where(), fitted, "the view moves to the match");
  await tool("Fit sheet (0)").click();
  await reads("fit after search", pct, /^100%$/);
  ok("searching the sheet finds its text and goes to it");

  // ---------- Callout links, back and forward ----------
  await viewer.getByRole("tab", { name: /^Links/ }).click();
  await viewer
    .getByLabel("Viewer panel")
    .getByRole("button", { name: /S-201/ })
    .first()
    .click();
  await on("S-201");
  await tool("Back (Alt+Left)").click();
  await on("S-101");
  await tool("Forward (Alt+Right)").click();
  await on("S-201");
  await tool("Previous sheet (Page Up)").click();
  await on("S-101");
  await stage.waitFor({ state: "visible" });
  await reads("fit on return", pct, /^100%$/);
  ok(
    "a callout opens the sheet it names; back, forward and previous sheet return"
  );

  /** Where a point on the page (its own units, 792 x 612 from the top left) is on the screen. */
  async function at(x, y) {
    const r = await stage.boundingBox();
    return [r.x + (x / 792) * r.width, r.y + (y / 612) * r.height];
  }
  async function pullPage(x0, y0, x1, y1) {
    await pull(...(await at(x0, y0)), ...(await at(x1, y1)));
  }
  async function clickPage(x, y, options) {
    await page.mouse.click(...(await at(x, y)), options);
  }
  const shot = async name => {
    if (evidence)
      await page.screenshot({ path: path.join(evidence, `${name}.png`) });
  };
  const props = viewer.getByLabel("Properties", { exact: true }).first();
  const pressed = name =>
    viewer
      .getByRole("button", { name, exact: true })
      .and(page.locator('[aria-pressed="true"]'))
      .waitFor();
  const near = (got, want, tol = 0.004) =>
    got.length === want.length &&
    got.every((p, i) => p.every((v, j) => Math.abs(v - want[i][j]) < tol));
  const frac = pts => pts.map(([x, y]) => [x / 792, y / 612]);

  // ---------- A markup saves as it is drawn ----------
  await page.keyboard.press("r");
  await pressed("Rectangle (R)");
  await pullPage(200, 120, 300, 180);
  const [drawn] = await until("new markup", marks, r => r.length === 1);
  assert.equal(drawn.kind, "rect");
  assert.ok(
    near(
      drawn.points,
      frac([
        [200, 120],
        [300, 180],
      ])
    ),
    `the rectangle is where it was drawn: ${JSON.stringify(drawn.points)}`
  );
  await pressed("Select (V)");
  ok("a rectangle saves as it is drawn and is left selected");

  const cardNote = props.getByRole("textbox", { name: "Note" });
  await cardNote.fill("Check weld per detail");
  await cardNote.blur();
  await until("note", marks, r => r[0]?.note === "Check weld per detail");
  ok("a note typed in Properties saves, and its letters pick no tools");

  // its edge, not its empty middle, is what the pointer takes hold of
  await pullPage(230, 120, 250, 150);
  const [moved] = await until("move", marks, r =>
    near(
      r[0].points,
      frac([
        [220, 150],
        [320, 210],
      ])
    )
  );
  assert.equal(moved.id, drawn.id);
  await page.keyboard.press("Control+z");
  await until("undo of the move", marks, r => near(r[0].points, drawn.points));
  await page.keyboard.press("Control+y");
  await until("redo of the move", marks, r => near(r[0].points, moved.points));
  await page.keyboard.press("Control+z");
  await until("undo again", marks, r => near(r[0].points, drawn.points));
  ok("dragging moves it; Ctrl+Z and Ctrl+Y undo and redo the move");

  await props
    .getByRole("combobox", { name: "Review status" })
    .selectOption("accepted");
  await until("status", marks, r => r[0].status === "accepted");
  await page.keyboard.press("v");
  await clickPage(250, 120);
  await page.keyboard.press("Delete");
  await until("delete", marks, r => r.length === 0);
  await page.keyboard.press("Control+z");
  const [back] = await until("undo of the delete", marks, r => r.length === 1);
  assert.deepEqual(
    [back.id, back.note, back.status, back.createdBy],
    [drawn.id, "Check weld per detail", "accepted", drawn.createdBy]
  );
  ok("undoing a delete brings back the same markup, note and status");

  // ---------- Changing it before the first save has returned ----------
  await page.route("**/api/trpc/drawings.applyMarks**", async route => {
    await new Promise(r => setTimeout(r, 700));
    await route.continue();
  });
  await page.keyboard.press("e");
  await pullPage(400, 120, 480, 180);
  await pullPage(440, 120, 440, 140);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  const nudge = (2 * 792) / 2000;
  await until(
    "edits made while saving",
    marks,
    r =>
      r.length === 2 &&
      r[1].kind === "ellipse" &&
      near(
        r[1].points,
        frac([
          [400 + nudge, 140],
          [480 + nudge, 200],
        ]),
        0.002
      )
  );
  await viewer.getByText("Saving…").waitFor({ state: "detached" });
  await page.unroute("**/api/trpc/drawings.applyMarks**");
  ok(
    "moving, nudging, deleting and undoing a markup still being saved all land"
  );

  // ---------- Typing on the sheet ----------
  await page.keyboard.press("t");
  await clickPage(100, 260);
  await viewer.getByLabel("Text on the sheet").waitFor();
  await page.keyboard.type("VERIFY ELEVATION");
  await page.keyboard.press("Escape");
  await until("text", marks, r =>
    r.some(m => m.kind === "text" && m.note === "VERIFY ELEVATION")
  );
  await page.keyboard.press("k");
  await pullPage(420, 280, 500, 320);
  await page.keyboard.type("Move this clip to clear the brace at grid B");
  await shot("typing");
  await clickPage(300, 480);
  const cloudnote = (
    await until("cloud with note", marks, r =>
      r.some(m => m.kind === "cloudnote")
    )
  ).find(m => m.kind === "cloudnote");
  assert.match(cloudnote.note, /^Move this clip/);
  assert.equal(cloudnote.points.length, 4);
  await page.keyboard.press("q");
  await pullPage(120, 430, 220, 470);
  await page.keyboard.type("Shim here");
  await page.keyboard.press("Control+Enter");
  await until("callout", marks, r =>
    r.some(m => m.kind === "callout" && m.note === "Shim here")
  );
  ok(
    "text, a cloud with its note and a callout are typed straight on the sheet"
  );

  // ---------- Snapping, and shapes placed point by point ----------
  await page.keyboard.press("l");
  await page.waitForTimeout(400);
  await pullPage(23, 23, 768, 22);
  const line = (
    await until("line", marks, r => r.some(m => m.kind === "line"))
  ).find(m => m.kind === "line");
  assert.ok(
    near(
      line.points,
      frac([
        [20, 20],
        [772, 20],
      ]),
      1e-5
    ),
    `the line snaps to the border's corners: ${JSON.stringify(line.points)}`
  );
  await page.keyboard.press("Shift+P");
  await clickPage(560, 420);
  await clickPage(640, 420);
  await clickPage(700, 470);
  await page.keyboard.press("Backspace");
  await clickPage(640, 480);
  await clickPage(560, 420);
  await until("polygon", marks, r =>
    r.some(m => m.kind === "polygon" && m.points.length === 3)
  );
  await page.keyboard.press("Shift+Alt+C");
  for (const x of [340, 370, 400]) await clickPage(x, 540);
  await page.keyboard.press("v");
  await until("count", marks, r =>
    r.some(m => m.kind === "count" && m.points.length === 3)
  );
  ok(
    "lines snap to the drawing, polygons close, and a count survives a new tool"
  );

  // ---------- Several at once ----------
  const n = (await marks()).length;
  await page.keyboard.press("v");
  await pullPage(180, 100, 520, 215);
  await reads("two selected", props.getByRole("heading"), /^2 markups$/);
  await props.getByRole("button", { name: "Blue color" }).click();
  await until(
    "color",
    marks,
    r => r.filter(m => m.color === "#1C7ED6").length === 2
  );
  await page.keyboard.press("Control+d");
  await until("duplicate", marks, r => r.length === n + 2);
  await page.keyboard.press("Control+z");
  await until("undo of the copy", marks, r => r.length === n);
  await page.keyboard.press("Control+z");
  await until(
    "undo of the color",
    marks,
    r => r.filter(m => m.color === "#1C7ED6").length === 0
  );
  ok("a box selects two markups; color, duplicate and undo act on both");

  // ---------- Right-click, table, CSV ----------
  await page.keyboard.press("Escape");
  await clickPage(250, 120, { button: "right" });
  await page.getByRole("menuitem", { name: "Review status" }).hover();
  await page.getByRole("menuitemradio", { name: "Rejected" }).click();
  await until(
    "status from the menu",
    marks,
    r => r.find(m => m.id === drawn.id)?.status === "rejected"
  );
  await page.keyboard.press("Control+Shift+L");
  const table = viewer.getByRole("region", { name: "Markup table" });
  await table.getByLabel("Filter by status").selectOption("rejected");
  await reads("filtered table", table.getByRole("status"), /^1 of /);
  await table.getByText("Check weld per detail").waitFor();
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    table.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  assert.equal(csv.suggestedFilename(), "S-101-markups.csv");
  await table.getByLabel("Filter by status").selectOption("");
  await shot("table");
  ok(
    "status is set from the right-click menu and filters the table; CSV exports"
  );

  // ---------- Scale and running length ----------
  await viewer.getByRole("button", { name: "Set the page's scale" }).click();
  await page.getByRole("button", { name: "Set scale by known length" }).click();
  await page
    .locator('[data-slot="dialog-overlay"]')
    .waitFor({ state: "detached" });
  // The closing box blocks the page until it has gone completely; a line drawn before that is lost.
  await page
    .getByRole("dialog", { name: "Page scale" })
    .waitFor({ state: "detached" });
  await page.waitForFunction(
    () => document.body.style.pointerEvents !== "none"
  );
  await pullPage(200, 560, 400, 560);
  await viewer.getByLabel("Real length of the line you drew").fill("20'");
  await viewer.getByRole("button", { name: "Set scale", exact: true }).click();
  await until("scale", scales, r => r.length === 1);
  await viewer.getByRole("button", { name: /^Scale: calibrated/ }).waitFor();
  await page.keyboard.press("m");
  await clickPage(200, 230);
  await clickPage(300, 230);
  await clickPage(300, 250);
  await page.keyboard.press("Enter");
  await until("running length", marks, r =>
    r.some(m => m.kind === "length" && m.points.length === 3)
  );
  await reads("total length", table.getByRole("status"), /Length 1[12]'-/);
  await viewer.getByRole("button", { name: /^Scale: calibrated/ }).click();
  await page.getByRole("button", { name: "Clear scale" }).click();
  await until("scale clear", scales, r => r.length === 0);
  ok(
    "a known length sets the scale, a running length adds up, the scale clears"
  );

  // ---------- Stamp ----------
  await page.keyboard.press("s");
  await props.getByRole("button", { name: "APPROVED AS NOTED" }).click();
  await clickPage(660, 200);
  const stamp = (
    await until("stamp", marks, r => r.some(m => m.kind === "stamp"))
  ).find(m => m.kind === "stamp");
  assert.match(stamp.note, /^APPROVED AS NOTED\nPat Manager · .*20\d\d$/);
  const [{ n: approvals }] = await q(
    "SELECT COUNT(*) n FROM drawing_revisions WHERE state NOT IN ('issued','draft','superseded')"
  );
  assert.equal(approvals, 0, "a stamp leaves the sheet's own status alone");
  await page.keyboard.press("v");
  await shot("viewer");
  ok("a stamp carries the reviewer's name and date");

  // ---------- Ctrl+K ----------
  await page.keyboard.press("Control+k");
  await page
    .getByPlaceholder("Type a tool, an action or a sheet number")
    .fill("S-201");
  assert.equal(
    await page.locator('[data-slot="dialog-content"]').count(),
    1,
    "only the viewer's own search opens"
  );
  await page.keyboard.press("Enter");
  await on("S-201");
  await tool("Back (Alt+Left)").click();
  await on("S-101");
  ok("Ctrl+K finds a sheet and opens it");

  // ---------- Export, a phone, close ----------
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    viewer
      .getByRole("button", { name: /^A PDF of this sheet with its markups/ })
      .click(),
  ]);
  assert.match(file.suggestedFilename(), /\.pdf$/i);
  if (evidence) await file.saveAs(path.join(evidence, "markups.pdf"));
  ok("PDF with markups downloads a file");
  await clickPage(250, 120);
  await shot("selected");

  // ---------- The Framing tab's own drawing tool ----------
  await viewer.getByRole("tab", { name: /^Framing/ }).click();
  await viewer.getByRole("button", { name: "Draw missed piece" }).click();
  await pullPage(400, 560, 600, 560);
  await viewer.getByText("Add missed piece", { exact: true }).waitFor();
  await shot("framing");
  await page.keyboard.press("v");
  await clickPage(250, 120);
  ok("the Framing tab's missed-piece tool still draws");

  // ---------- Someone else removed it first ----------
  await q("UPDATE drawing_marks SET deletedAt=NOW() WHERE id=?", [drawn.id]);
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Try again" }).waitFor();
  await reads(
    "the removed markup leaves the screen",
    props.getByRole("heading"),
    /^Properties$/
  );
  ok("changing a markup someone else removed says so and drops it");
  await viewer.getByRole("button", { name: "Close markup table" }).click();
  await viewer.getByRole("button", { name: "Hide properties" }).click();
  await viewer.getByRole("button", { name: "Hide side panel" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await tool("Fit sheet (0)").click();
  await tool("Markup tools").click();
  await viewer.getByRole("button", { name: "More shapes" }).click();
  await page.getByRole("menuitem", { name: /^Rectangle/ }).click();
  await viewer
    .getByRole("button", { name: "More shapes, now Rectangle" })
    .waitFor();
  // .ux-profile.md: 44px targets, 12px text, nothing wider than the screen, with each panel open.
  const measure = async what => {
    const bad = await viewer.evaluate(root => {
      const shown = el => el.checkVisibility({ visibilityProperty: true });
      const found = [];
      for (const b of root.querySelectorAll(
        "button:not([role=switch]),select,a[href],input:not([type=checkbox])"
      )) {
        const r = b.getBoundingClientRect();
        if (shown(b) && (r.width < 43.5 || r.height < 43.5))
          found.push(
            `${b.getAttribute("aria-label") || b.innerText}: ${r.width}x${r.height}`
          );
      }
      for (const el of root.querySelectorAll("*"))
        if (
          !el.closest("svg") &&
          shown(el) &&
          [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()) &&
          parseFloat(getComputedStyle(el).fontSize) < 11.99
        )
          found.push(`small text: ${el.textContent.slice(0, 30)}`);
      if (root.scrollWidth > root.clientWidth + 1)
        found.push(
          `scrolls sideways by ${root.scrollWidth - root.clientWidth}`
        );
      return found;
    });
    await shot(`phone-${what}`);
    assert.deepEqual(bad, [], `phone, ${what}`);
  };
  await measure("tools");
  const paper = await viewer.getByLabel(/^Drawing\. /).boundingBox();
  const [midX, midY] = [paper.x + paper.width / 2, paper.y + paper.height / 2];
  await page.mouse.move(midX - 40, midY - 20);
  await page.mouse.down();
  await page.mouse.move(midX + 40, midY + 20, { steps: 4 });
  await page.mouse.up();
  await viewer
    .getByRole("button", { name: "Properties", exact: true })
    .first()
    .waitFor();
  await measure("markup picked");
  await viewer
    .getByRole("button", { name: "Properties", exact: true })
    .first()
    .click();
  await measure("properties");
  await viewer.getByRole("button", { name: "Hide properties" }).click();
  await viewer.getByRole("button", { name: "Show side panel" }).click();
  await measure("sheets");
  await viewer.getByRole("button", { name: "Hide side panel" }).click();
  await page.setViewportSize({ width: 1600, height: 1000 });
  ok("the tools are reachable in a phone-sized window");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Alt+C");
  await tool("Fit sheet (0)").click();
  await clickPage(500, 90);
  await clickPage(530, 90);
  await viewer.getByRole("button", { name: "Close viewer (Esc)" }).click();
  await viewer.waitFor({ state: "detached" });
  await until("count kept on closing", marks, r =>
    r.some(m => m.kind === "count" && m.points.length === 2)
  );
  ok("closing the viewer keeps the count under way");

  assert.deepEqual(errors, [], "the pages threw script errors");
  console.log(`\nSheet viewer: ${steps} checks passed.`);
  await context.close();
} catch (e) {
  failed = true;
  console.error(`\nFAILED after ${steps} check(s)`);
  console.error(e);
  if (evidence)
    await page
      ?.screenshot({
        path: path.join(evidence, "viewer-failure.png"),
        fullPage: true,
      })
      .catch(() => {});
} finally {
  await page
    ?.context()
    .close()
    .catch(() => {});
  server.kill();
  await db.end();
  const x = await mysql.createConnection(base);
  await x.query(`DROP DATABASE IF EXISTS \`${database}\``);
  await x.end();
  rmSync(work, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
}
process.exit(failed ? 1 : 0);
