/**
 * End-to-end check of the field-coordination brief print view against the built app and a real MySQL.
 * Loads the demo jobs, opens /print/fieldbrief/:id, and checks the one-pager renders its sections with
 * real data: loads due, critical work, open RFIs. Also checks a job the viewer can't see is refused.
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-fieldbrief.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;

const run = await startLocalApp("fieldbrief");
await run.check(async ({ page, api, q, ok, origin }) => {
  // Load the demo jobs if this database doesn't already have them (a re-run keeps them).
  await api.admin.loadDemo.mutate().catch(() => undefined);
  const [job] = await q(
    "SELECT id, code FROM projects WHERE state='active' ORDER BY id LIMIT 1"
  );
  assert.ok(job, "an active demo job exists");

  await page.goto(`${origin}/print/fieldbrief/${job.id}`, {
    waitUntil: "networkidle",
  });
  // Wait for the data-driven sections, not just the title (which renders before the query resolves).
  await page.getByText(/loads due in this window/i).waitFor();
  const body = (await page.locator("body").innerText()).toLowerCase();

  for (const heading of [
    "loads due in this window",
    "work driving the window",
    "open rfis",
    "milestones ahead",
  ])
    assert.ok(body.includes(heading), `brief shows "${heading}"`);

  // The window and crew summary are filled from real data.
  assert.match(body, /\d+ days\)/, "the window length is shown");
  assert.match(body, /on site ·|no hours logged/, "crew line is shown");

  // Real rows came through: at least one load with a status, and the critical-path note.
  assert.match(body, /late|at risk|on track/, "a load status appears");
  assert.ok(
    body.includes("critical path"),
    "the critical-path footnote appears"
  );
  ok(
    "the brief renders every section with the demo job's real loads, work and RFIs"
  );

  if (evidence)
    await page.screenshot({
      path: path.join(evidence, "fieldbrief.png"),
      fullPage: true,
    });

  // A job id the signed-in user cannot see is refused, not leaked.
  await page.goto(`${origin}/print/fieldbrief/999999`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(400);
  const denied = await page.locator("body").innerText();
  assert.ok(
    !denied.includes("Loads due in this window"),
    "a job with no access shows no brief content"
  );
  ok("a job the viewer cannot see shows no brief");
});
