/**
 * End-to-end check of typing into the schedule grid, in a real browser against the built app and a real MySQL.
 *
 *   a date without a year -> a start before the job start -> a task taken back to 0% -> a finished task -> Enter
 *   without a change -> clicking from cell to cell -> indent with a cell open, by button, by key and for checked
 *   rows -> why a row cannot be indented -> a linked task says what holds it, and can be pinned -> undo -> the
 *   date picker -> summary rows -> the Tasks page -> the grid never moves under the pointer
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-schedule-entry.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
const iso = d => d.toISOString().slice(0, 10);
/** The first Wednesday on or after a day: a work day on every calendar this check runs with. */
const wed = day => {
  const d = new Date(`${day}T00:00:00Z`);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
};
const plus = (day, n) => iso(new Date(Date.parse(day) + n * 86400000));
const us = day => {
  const [y, m, d] = day.split("-").map(Number);
  return `${m}/${d}/${y}`;
};
const today = iso(new Date());
const Y = Number(today.slice(0, 4)) + 1;
const jobStart = wed(plus(today, -70));

const run = await startLocalApp("schedule-entry");
await run.check(async ({ page, api, q, ok, origin }) => {
  const { id: job } = await api.projects.create.mutate({
    code: "26-900",
    name: "Entry check",
    startDate: jobStart,
    state: "active",
  });
  const t = {};
  for (const [name, start] of [
    ["Alpha", wed(`${Y}-12-14`)],
    ["Bravo"],
    ["Charlie"],
    ["Delta"],
    ["Echo"],
    ["Foxtrot"],
    ["Golf"],
  ])
    t[name] = (
      await api.tasks.create.mutate({
        projectId: job,
        name,
        durationDays: 3,
        ...(start ? { startDate: start } : {}),
      })
    ).id;
  await api.tasks.update.mutate({ id: t.Bravo, percentComplete: 50 });
  await api.tasks.update.mutate({ id: t.Bravo, percentComplete: 0 });
  // A row left over from before 0% cleared the actual start.
  await q("UPDATE tasks SET actualStart=?, status='in_progress' WHERE id=?", [
    jobStart,
    t.Bravo,
  ]);
  await api.tasks.update.mutate({ id: t.Delta, percentComplete: 100 });
  await api.tasks.addDependency.mutate({
    predecessorId: t.Alpha,
    successorId: t.Golf,
    type: "FS",
    lagDays: 0,
  });

  const row = async name => {
    const [r] = await q(
      "SELECT parentId, startDate, finishDate, constraintType, constraintDate, actualStart, actualFinish, durationDays FROM tasks WHERE id=?",
      [t[name]]
    );
    return Object.fromEntries(
      Object.entries(r).map(([k, v]) => [k, v instanceof Date ? iso(v) : v])
    );
  };
  /** Wait for the row to read this way: a save and its recalculation take a moment. */
  const expect = async (name, want, label) => {
    let got;
    for (let i = 0; i < 60; i++) {
      got = await row(name);
      if (Object.entries(want).every(([k, v]) => got[k] === v)) {
        if (label) ok(label);
        return;
      }
      await page.waitForTimeout(100);
    }
    assert.fail(`${label ?? name}: ${JSON.stringify({ want, got })}`);
  };
  const cell = (name, column) =>
    page.locator(`[data-grid-cell="${t[name]}:${column}"]`);
  const editor = (name, column) => cell(name, column).locator("input").first();
  const idle = () =>
    page.waitForFunction(
      () => !document.querySelector("[data-cell-editor] input[readonly]")
    );
  const type = async (name, column, text) => {
    await cell(name, column).click();
    await editor(name, column).fill(text);
    await editor(name, column).press("Enter");
    await editor(name, column).waitFor({ state: "detached" });
  };
  const toast = text =>
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
  const tool = name => page.getByRole("button", { name, exact: true });

  await page.goto(`${origin}/jobs/${job}/schedule`);
  await cell("Alpha", "startDate").waitFor();

  const nextJan = wed(`${Y + 1}-01-04`);
  await type(
    "Alpha",
    "startDate",
    us(nextJan).split("/").slice(0, 2).join("/")
  );
  await expect(
    "Alpha",
    { startDate: nextJan },
    "a date typed without a year in December lands next month"
  );

  const early = wed(plus(jobStart, -14));
  await type("Charlie", "startDate", us(early));
  await expect(
    "Charlie",
    { startDate: early },
    "a start before the job start holds"
  );

  const later = wed(`${Y}-03-08`);
  await type("Bravo", "startDate", us(later));
  await expect(
    "Bravo",
    { startDate: later, actualStart: null },
    "a task taken back to 0% can be moved"
  );

  const began = wed(plus(today, -35));
  await type("Delta", "startDate", us(began));
  await expect("Delta", { startDate: began, actualStart: began });
  await type("Delta", "finishDate", us(plus(began, 7)));
  await expect(
    "Delta",
    { finishDate: plus(began, 7), actualFinish: plus(began, 7) },
    "a finished task takes a corrected start and finish"
  );

  await cell("Echo", "startDate").click();
  await editor("Echo", "startDate").press("Enter");
  await page.waitForTimeout(400);
  await expect(
    "Echo",
    { constraintType: "asap", constraintDate: null },
    "Enter without a change writes nothing"
  );

  const moved = wed(`${Y}-04-12`);
  await cell("Echo", "startDate").click();
  await editor("Echo", "startDate").fill(us(moved));
  await cell("Foxtrot", "durationDays").click();
  await editor("Foxtrot", "durationDays").waitFor();
  await expect(
    "Echo",
    { startDate: moved },
    "clicking another cell saves the date and opens that cell"
  );

  // Foxtrot's cell is open now, with nothing typed.
  await tool("Indent").click();
  await expect(
    "Foxtrot",
    { parentId: t.Echo },
    "Indent works while a cell is open"
  );
  await tool(/^Undo move/).click();
  await expect("Foxtrot", { parentId: null });
  await expect(
    "Echo",
    { startDate: moved, durationDays: 3 },
    "undo puts the row back and the row above keeps its own dates"
  );

  await cell("Foxtrot", "name").click();
  await editor("Foxtrot", "name").fill("Foxtrot east");
  await editor("Foxtrot", "name").press("Alt+ArrowRight");
  await expect("Foxtrot", { parentId: t.Echo });
  const [{ name: renamed }] = await q("SELECT name FROM tasks WHERE id=?", [
    t.Foxtrot,
  ]);
  assert.equal(renamed, "Foxtrot east");
  ok("Alt+Right in an open cell saves the typing, then indents");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(
    "Foxtrot",
    { parentId: null },
    "the keyboard stays on the row, so Alt+Left outdents it"
  );

  await page.getByLabel("Select Charlie").click();
  await page.getByLabel("Select Delta").click();
  await tool("Indent").click();
  await expect("Charlie", { parentId: t.Bravo });
  await expect("Delta", { parentId: t.Bravo });
  await expect(
    "Foxtrot",
    { parentId: null },
    "Indent moves the checked rows together, not the row last clicked"
  );
  if (evidence)
    await page.screenshot({
      path: path.join(evidence, "schedule-entry-indent.png"),
    });
  await page.getByLabel("Select Charlie").click();
  await page.getByLabel("Select Delta").click();

  await cell("Bravo", "startDate").click();
  await toast("takes its dates, days and %").waitFor();
  ok("a summary row says why its dates cannot be typed");

  // Charlie is the first row under Bravo now.
  await cell("Charlie", "name").click();
  await page.keyboard.press("Escape");
  // Dimmed, but still pressable: Playwright will not click aria-disabled unless told to.
  await tool("Indent").click({ force: true });
  await toast("no row above to indent under").waitFor();
  ok("a row that cannot be indented says why");

  const before = await row("Golf");
  const wish = wed(`${Y}-06-07`);
  await type("Golf", "startDate", us(wish));
  await toast("Follows Alpha").waitFor();
  assert.equal((await row("Golf")).startDate, before.startDate);
  if (evidence)
    await page.screenshot({
      path: path.join(evidence, "schedule-entry-held.png"),
    });
  ok("a linked task that stays put says which task holds it");
  await page.getByRole("button", { name: /^Pin to/ }).click();
  await expect(
    "Golf",
    { startDate: wish, constraintType: "mso" },
    "and can be pinned to the typed day"
  );
  await type("Golf", "startDate", "");
  await expect(
    "Golf",
    { startDate: before.startDate, constraintType: "asap" },
    "an emptied start hands it back to its link"
  );

  const picked = wed(`${Y}-05-10`);
  await cell("Echo", "startDate").click();
  await page.getByRole("button", { name: "Pick a date" }).waitFor();
  await cell("Echo", "startDate")
    .locator("input[type=date]")
    .evaluate((node, value) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      ).set.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    }, picked);
  await editor("Echo", "startDate").press("Enter");
  await expect("Echo", { startDate: picked }, "the date picker fills the cell");

  // Opening a cell must not push the rows down: a double-click would land on another row.
  await idle();
  const top = async () => (await cell("Echo", "name").boundingBox()).y;
  const at = await top();
  await cell("Echo", "durationDays").click();
  await editor("Echo", "durationDays").fill("0x");
  await editor("Echo", "durationDays").press("Enter");
  await page.locator("#gantt-edit-error").waitFor();
  assert.equal(await top(), at);
  if (evidence)
    await page.screenshot({
      path: path.join(evidence, "schedule-entry-error.png"),
    });
  await tool("Indent").click({ force: true });
  await toast("open cell is not saved").waitFor();
  ok("a bad value keeps the grid still and says what to fix");
  await page.getByRole("button", { name: "Revert" }).click();

  await page.goto(`${origin}/jobs/${job}/tasks`);
  const echoRow = page.getByRole("row").filter({
    has: page.getByRole("button", { name: "Actions for Echo" }),
  });
  await echoRow.getByLabel(/^Start for /).fill(moved);
  await echoRow.getByLabel(/^Start for /).press("Enter");
  await expect("Echo", { startDate: moved });
  await echoRow.getByLabel(/^Finish for /).fill(plus(moved, 7));
  await echoRow.getByLabel(/^Finish for /).press("Enter");
  await expect(
    "Echo",
    { startDate: moved, finishDate: plus(moved, 7) },
    "start and finish can be typed on the Tasks page"
  );
  await page.getByRole("button", { name: "Actions for Golf" }).click();
  await page.getByRole("menuitem", { name: "Indent" }).click();
  await expect("Golf", { parentId: t.Foxtrot }, "indent on the Tasks page");
  // Echo gains a link, then Foxtrot goes under it: the link would be lost, so it asks first.
  await api.tasks.addDependency.mutate({
    predecessorId: t.Alpha,
    successorId: t.Echo,
    type: "FS",
    lagDays: 0,
  });
  await page.reload();
  await page.getByRole("button", { name: "Actions for Foxtrot east" }).click();
  await page.getByRole("menuitem", { name: "Indent" }).click();
  await page.getByText('Turn "Echo" into a summary?').waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(
    "Foxtrot",
    { parentId: null },
    "indenting under a linked task asks before removing its links"
  );

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${origin}/jobs/${job}/schedule`);
  // The first row on screen: this job starts with the template's rows.
  await page.locator('[data-grid-cell$=":name"]').first().click();
  await page.getByLabel("Retained draft value").waitFor();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
  if (evidence)
    await page.screenshot({
      path: path.join(evidence, "schedule-entry-phone.png"),
    });
  ok("the open cell fits a phone");
});
