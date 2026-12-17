/**
 * End-to-end check of crew hours and the manpower look-ahead, in a real browser against the built
 * app and a real MySQL. Every number is typed into the screens; what landed is read from the database.
 *
 *   enter a week of regular and overtime hours on two jobs -> bad values and 24-hour days refused
 *   -> save -> change and remove -> history shows each change -> choose counted roles -> plan
 *   headcount, fill a week, see the shortage -> mark a person out
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-crew.mjs [evidence-dir]
 *
 * Browser: the Playwright Chromium by default; E2E_BROWSER_CHANNEL=chrome uses an installed Chrome.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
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
const database = `sbp_e2e_crew_${Date.now()}`,
  port = 3660 + Math.floor(Math.random() * 240), // above 3659, which fetch() refuses
  origin = `http://localhost:${port}`;
const work = mkdtempSync(path.join(tmpdir(), "sbp-crew-"));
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
    executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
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
  await q(
    "INSERT INTO job_roles(name,costRate,billRate) VALUES('Foreman',54,90),('Journeyman Ironworker',47,80),('Apprentice Ironworker',31,58),('Project Manager',70,120)"
  );
  if (!(await q("SELECT COUNT(*) n FROM time_codes"))[0].n)
    await q(
      "INSERT INTO time_codes(name,billable,multiplier) VALUES('Regular',1,1),('Overtime',1,1.5)"
    );
  const roles = await q("SELECT id,name FROM job_roles ORDER BY id");
  const role = n => roles.find(r => r.name.includes(n))?.id ?? null;
  const names = [
    ["Alex Rivera", "Foreman"],
    ["Blake Chen", "Journeyman"],
    ["Casey Ortiz", "Journeyman"],
    ["Drew Patel", "Journeyman"],
    ["Eli Brooks", "Journeyman"],
    ["Fran Diaz", "Apprentice"],
    ["Gale Kim", "Apprentice"],
    ["Harper Lee", "Journeyman"],
  ];
  for (const [name, r] of names)
    await api.admin.users.create.mutate({
      name,
      accessType: "passive",
      jobRoleId: role(r),
    });
  const today = new Date().toISOString().slice(0, 10);
  await api.projects.create.mutate({
    code: "25-101",
    name: "Riverside Medical Office",
    startDate: today,
    template: "erection",
    sequenceCount: 2,
  });
  await api.projects.create.mutate({
    code: "25-102",
    name: "Hilltop Parking Structure",
    startDate: today,
    template: "erection",
    sequenceCount: 2,
  });
  await q("UPDATE projects SET state='active'");

  // ---------- Enter hours ----------
  await page.goto(`${origin}/crew`);
  await page.getByText("No hours for the week").waitFor();
  await page.getByRole("button", { name: "Add a job to this week" }).click();
  await page.getByPlaceholder("Search jobs…").fill("River");
  await page.keyboard.press("Enter");
  for (const who of ["Alex", "Blake", "Casey"]) {
    await page.getByRole("button", { name: "Add worker" }).first().click();
    await page.getByPlaceholder("Search the register…").fill(who);
    await page.keyboard.press("Enter");
  }
  /** Everything typed has reached the server. There is no Save button: the screen saves itself. */
  const saved = () =>
    page.locator('[data-save-state="saved"]').waitFor({ timeout: 15000 });
  const box = (who, day, kind) =>
    page.getByLabel(new RegExp(`^${who}.*, ${day} .*, ${kind} hours$`));
  for (const who of ["Alex Rivera", "Blake Chen", "Casey Ortiz"])
    for (const d of ["Mon", "Tue", "Wed"])
      await box(who, d, "regular").fill("8");
  await box("Alex Rivera", "Mon", "overtime").fill("2");
  await saved();
  assert.deepEqual(
    (await q("SELECT COUNT(*) n, SUM(hours) h FROM time_entries"))[0],
    { n: 10, h: 74 },
    "the hours typed are stored without pressing anything"
  );
  ok("hours save by themselves as they are typed: there is no Save button");
  await box("Blake Chen", "Tue", "regular").fill("8.1");
  await page
    .getByText("Not saved yet: fix the boxes outlined in red")
    .waitFor();
  await page.waitForTimeout(1500);
  assert.equal(
    (await q("SELECT SUM(hours) h FROM time_entries"))[0].h,
    74,
    "a figure that is not a quarter hour is not stored, and the screen says so"
  );
  await box("Blake Chen", "Tue", "regular").fill("7.5");
  await saved();
  // Foreman 54/h: 24 regular + 2 overtime at 1.5. Journeymen 47/h: 23.5 and 24 regular.
  assert.deepEqual(
    (
      await q(
        "SELECT COUNT(*) n, SUM(hours) h, SUM(costAmount) cost, MIN(state) st, MIN(source) src FROM time_entries"
      )
    )[0],
    { n: 10, h: 73.5, cost: 3690.5, st: "approved", src: "crew" }
  );
  ok(
    "a week of regular and overtime hours is stored as approved crew entries, priced by rate"
  );
  // second job, 24h guard
  await page.getByRole("button", { name: "Add a job to this week" }).click();
  await page.getByPlaceholder("Search jobs…").fill("Hilltop");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Add worker" }).nth(1).click();
  await page.getByPlaceholder("Search the register…").fill("Alex");
  await page.keyboard.press("Enter");
  await page
    .getByLabel(/^Alex Rivera, Mon .*, regular hours$/)
    .nth(1)
    .fill("16");
  await page
    .getByText("Not saved yet: a worker has more than 24 hours in one day")
    .waitFor();
  await page.waitForTimeout(1500);
  assert.equal(
    (await q("SELECT COUNT(*) n FROM time_entries"))[0].n,
    10,
    "a 24-hour day across two jobs is not stored"
  );
  ok(
    "a value that is not a quarter hour, and a 24-hour day across two jobs, are both held back and flagged"
  );
  await page
    .getByLabel(/^Alex Rivera, Mon .*, regular hours$/)
    .nth(1)
    .fill("4");
  await saved();
  assert.equal((await q("SELECT COUNT(*) n FROM time_entries"))[0].n, 11);
  // change + remove
  await box("Casey Ortiz", "Wed", "regular").fill("");
  await saved();
  await page.waitForTimeout(600);
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export week (CSV)" }).click(),
  ]);
  assert.match(
    dl.suggestedFilename(),
    /^crew-hours-week-of-\d{4}-\d{2}-\d{2}\.csv$/
  );
  // A worker put on a job with no hours yet is still there after a reload.
  await page.getByRole("button", { name: "Add worker" }).first().click();
  await page.getByPlaceholder("Search the register…").fill("Drew");
  await page.keyboard.press("Enter");
  await page.getByText("Drew Patel").first().waitFor();
  await saved();
  assert.deepEqual(
    await q(
      "SELECT u.name, r.projectId FROM crew_roster r JOIN users u ON u.id=r.userId ORDER BY r.projectId, u.name"
    ),
    [
      { name: "Alex Rivera", projectId: 1 },
      { name: "Blake Chen", projectId: 1 },
      { name: "Casey Ortiz", projectId: 1 },
      { name: "Drew Patel", projectId: 1 },
      { name: "Alex Rivera", projectId: 2 },
    ]
  );
  await page.reload();
  await page.getByText("Riverside Medical Office").first().waitFor();
  await page.getByText("Drew Patel").first().waitFor();
  assert.equal(await box("Blake Chen", "Tue", "regular").inputValue(), "7.5");
  assert.equal(await box("Casey Ortiz", "Wed", "regular").inputValue(), "");
  assert.equal(await box("Drew Patel", "Mon", "regular").inputValue(), "");
  await saved();
  ok(
    "a worker assigned to a job with no hours yet, and a removal, are both still there after a reload"
  );
  // Type a number and leave the screen at once: it is not lost.
  await box("Blake Chen", "Mon", "regular").fill("10");
  await page.getByRole("button", { name: "Hours history" }).click();
  await page.getByText("8 h changed to 10 h").waitFor();
  await page.getByRole("button", { name: "Enter hours" }).click();
  await page.getByText("Riverside Medical Office").first().waitFor();
  assert.equal(await box("Blake Chen", "Mon", "regular").inputValue(), "10");
  await saved();
  assert.deepEqual(
    (await q("SELECT COUNT(*) n, SUM(hours) h FROM time_entries"))[0],
    { n: 10, h: 71.5 }
  );
  ok(
    "a number typed just before switching to another tab is stored and is there on return"
  );

  // The server drops one save (as during a deploy): nothing is lost, and it is sent again unasked.
  await page.route("**/api/trpc/crew.saveWeek**", route => route.abort(), {
    times: 1,
  });
  await box("Drew Patel", "Mon", "regular").fill("6");
  await page.getByText("The server could not be reached").waitFor();
  assert.equal(await box("Drew Patel", "Mon", "regular").inputValue(), "6");
  await saved();
  assert.deepEqual(
    (await q("SELECT COUNT(*) n, SUM(hours) h FROM time_entries"))[0],
    { n: 11, h: 77.5 }
  );
  await box("Drew Patel", "Mon", "regular").fill("");
  await saved();
  ok(
    "a save the server never received stays on screen and is sent again by itself"
  );

  // ---------- Weekly roster ----------
  await page.getByRole("button", { name: "Weekly roster" }).click();
  await page.locator("table[data-roster]").waitFor();
  const rosterRow = async who =>
    (await page.locator(`tr[data-worker="${who}"] td`).allInnerTexts()).map(t =>
      t.replace(/\s+/g, " ").trim()
    );
  // Blake: Mon 10, Tue 7.5, Wed 8, all regular.
  assert.deepEqual((await rosterRow("Blake Chen")).slice(1, 11), [
    "10",
    "7.5",
    "8",
    "–",
    "–",
    "–",
    "–",
    "25.5",
    "–",
    "25.5",
  ]);
  // Alex: 8 a day on Riverside Mon-Wed with 2 overtime on Monday, plus 4 on Hilltop on Monday.
  const alex = await rosterRow("Alex Rivera");
  assert.deepEqual(alex.slice(1, 4), ["14 2 OT", "8", "8"]);
  assert.deepEqual(alex.slice(8, 11), ["28", "2", "30"]);
  assert.match(alex[11], /\(26\).*\(4\)/);
  // Someone in the register with nothing this week is still listed.
  const drew = await rosterRow("Drew Patel");
  assert.equal(drew[10], "–");
  assert.equal(drew[11], "No hours this week");
  const sum = Number((await q("SELECT SUM(hours) h FROM time_entries"))[0].h);
  assert.equal(
    (await page.locator("tr[data-total] [data-week-total]").innerText()).trim(),
    String(sum),
    "the roster total is every hour stored for the week"
  );
  await page.getByText("Show people with no hours").click();
  await page
    .locator('tr[data-worker="Drew Patel"]')
    .waitFor({ state: "detached" });
  assert.equal(
    (await page.locator("tr[data-total] [data-week-total]").innerText()).trim(),
    String(sum)
  );
  if (evidence)
    await page.screenshot({
      path: path.join(evidence, "crew-roster.png"),
      fullPage: true,
    });
  ok(
    "the weekly roster lists everyone in the register with hours for each day and the week total"
  );

  // Filter by job: only that job's hours, only the people who had hours on it.
  const [hilltop] = await q(
    "SELECT p.id, SUM(t.hours) h FROM projects p JOIN time_entries t ON t.projectId=p.id WHERE p.name LIKE 'Hilltop%' GROUP BY p.id"
  );
  await page
    .locator("select[data-job-filter]")
    .selectOption(String(hilltop.id));
  await page
    .locator('tr[data-worker="Blake Chen"]')
    .waitFor({ state: "detached" });
  const alexHilltop = await rosterRow("Alex Rivera");
  assert.deepEqual(alexHilltop.slice(1, 4), ["4", "–", "–"]);
  assert.equal(alexHilltop[10], "4");
  assert.equal(
    (await page.locator("tr[data-total] [data-week-total]").innerText()).trim(),
    String(Number(hilltop.h)),
    "with a job picked, the total is that job's hours only"
  );
  await page
    .locator("select[data-job-filter]")
    .selectOption({ label: "All jobs" });
  await page.locator('tr[data-worker="Blake Chen"]').waitFor();
  assert.equal(
    (await page.locator("tr[data-total] [data-week-total]").innerText()).trim(),
    String(sum)
  );
  ok("the weekly roster filters to one job: its hours and its people only");

  // ---------- History ----------
  await page.getByRole("button", { name: "Hours history" }).click();
  await page.getByText("8 h changed to 10 h").waitFor();
  await page.getByText("Removed 8 h").waitFor();
  // The list was on screen earlier and refreshes on return: wait for the refreshed rows.
  await page.waitForFunction(
    () => document.querySelectorAll("tbody tr").length === 16
  );
  assert.deepEqual(
    await q(
      "SELECT action, COUNT(*) n FROM time_entry_history GROUP BY action ORDER BY action"
    ),
    [
      { action: "create", n: 12 },
      { action: "delete", n: 2 },
      { action: "update", n: 2 },
    ]
  );
  assert.equal(
    (
      await q(
        "SELECT COUNT(DISTINCT actorName) n FROM time_entry_history WHERE actorName='Pat Manager'"
      )
    )[0].n,
    1
  );
  ok(
    "the history lists every hour added, changed and removed, with who did it"
  );

  // ---------- Look-ahead ----------
  await page
    .getByRole("button", { name: "3-week manpower look-ahead" })
    .click();
  await page.getByText("Which job roles count as field manpower").waitFor();
  for (const r of [
    "Foreman",
    "Journeyman Ironworker",
    "Apprentice Ironworker",
  ]) {
    await page.getByLabel(r, { exact: true }).first().check();
    await page.getByText(`${r} now counts as available. Saved.`).waitFor();
  }
  assert.equal(
    (await q("SELECT value FROM settings WHERE `key`='manpower'"))[0].value
      .roleIds.length,
    3,
    "each tick is stored as it is made"
  );
  const kpi = async label =>
    (
      await page.locator(".ks-panel", { hasText: label }).first().innerText()
    ).replace(/\s+/g, " ");
  assert.match(
    await kpi("Field manpower in the register"),
    /register 8 /,
    "the 8 field hands, not the manager"
  );
  ok("available people come from the register: active, in a counted job role");
  // Third-week Monday: always a day still ahead, whatever day this runs on.
  const first1 = page.locator('[data-count="0:14"]');
  const first2 = page.locator('[data-count="1:14"]');
  await first1.fill("6");
  await first2.fill("5");
  assert.match(await kpi("Days short in these 3 weeks"), /weeks 1 /);
  assert.match(
    await kpi("Worst shortage"),
    /3 short/,
    "6 + 5 needed against 8 available"
  );
  ok("the shortage shows as the numbers are typed");
  // Fill next week from its first working day. The board hides holidays (Christmas, Thanksgiving...), so the
  // columns come from the company calendar rather than assuming Monday to Friday.
  const monday = new Date(`${today}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const board = await api.manpower.board.query({
    start: monday.toISOString().slice(0, 10),
  });
  const nextWeek = [7, 8, 9, 10, 11].filter(i => board.workDays[i]);
  assert.ok(nextWeek.length >= 2, "next week has working days to fill");
  const nextMon1 = page.locator(`[data-count="0:${nextWeek[0]}"]`);
  await nextMon1.fill("4");
  await page
    .getByRole("button", { name: /^Fill the week of .* for Riverside/ })
    .nth(1)
    .click();
  assert.deepEqual(
    await Promise.all(
      nextWeek.map(i => page.locator(`[data-count="0:${i}"]`).inputValue())
    ),
    nextWeek.map(() => "4")
  );
  await page.locator(`[data-count="1:${nextWeek[0]}"]`).fill("x");
  await page
    .getByText(/Not saved yet: fix the boxes outlined in red/)
    .waitFor();
  await page.locator(`[data-count="1:${nextWeek[0]}"]`).fill("3");
  await saved();
  assert.deepEqual(
    (
      await q(
        "SELECT projectId, headcount FROM manpower_needs ORDER BY projectId, day"
      )
    ).map(n => `${n.projectId}:${n.headcount}`),
    [...nextWeek.map(() => "1:4"), "1:6", "2:3", "2:5"]
  );
  ok(
    "a plan typed across two jobs, with one week filled from its Monday, is stored cell for cell without a Save button"
  );
  // mark someone out
  await page.getByRole("button", { name: "Choose a person" }).click();
  await page.getByPlaceholder("Search field manpower…").fill("Blake");
  await page.keyboard.press("Enter");
  const days = (await api.manpower.board.query({ start: today })).days;
  await page.locator('input[type="date"]').nth(0).fill(days[7]);
  await page.locator('input[type="date"]').nth(1).fill(days[9]);
  await page.getByPlaceholder("Vacation, training…").fill("Vacation");
  await page.getByRole("button", { name: "Mark out" }).click();
  // Next Monday: 8 in the register, 1 out, 4 + 3 needed.
  await page
    .locator("tr", { hasText: "Available" })
    .getByText("1 out")
    .first()
    .waitFor();
  assert.equal((await q("SELECT COUNT(*) n FROM manpower_out"))[0].n, 3);
  const b = await api.manpower.board.query({ start: today });
  assert.equal(b.pool.length, 8);
  assert.equal(b.outs.length, 3);
  ok(
    "a person marked out for three days comes off the available count on those days"
  );
  const [dl2] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export (CSV)" }).click(),
  ]);
  assert.match(dl2.suggestedFilename(), /^manpower-look-ahead-/);
  assert.deepEqual(errors, [], "the pages threw script errors");
  console.log(`\nCrew hours and manpower: ${steps} checks passed.`);
  await context.close();
} catch (e) {
  failed = true;
  console.error(`\nFAILED after ${steps} check(s)`);
  console.error(e);
  if (evidence)
    await page
      ?.screenshot({
        path: path.join(evidence, "crew-failure.png"),
        fullPage: true,
      })
      .catch(() => {});
} finally {
  server.kill();
  await db.end();
  const x = await mysql.createConnection(base);
  await x.query(`DROP DATABASE IF EXISTS \`${database}\``);
  await x.end();
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
