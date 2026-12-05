/**
 * End-to-end check of bringing a 3D model onto a job, in a real browser against the built app and a real MySQL.
 * The file is chosen in the screen's own file field and read by the browser's IFC reader, the way a person's
 * upload is. What landed is then read from the database.
 *
 *   open a job's Model tab -> Imported models -> choose an IFC, name it, Upload model
 *   -> the file is stored, read and indexed -> the model shows as ready with its elements
 *   -> a file that is not an IFC is refused with a reason and nothing is saved
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-ifc-import.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const SAMPLE =
  "client/src/features/model/imports/__fixtures__/shipping-assembly.ifc";

const run = await startLocalApp("ifc");
await run.check(async ({ page, api, q, ok, origin, work }) => {
  const today = new Date().toISOString().slice(0, 10);
  await api.projects.create.mutate({
    code: "25-301",
    name: "Model Import Check",
    startDate: today,
    template: "erection",
    sequenceCount: 1,
  });
  await q("UPDATE projects SET state='active'");
  const [{ id: jobId }] = await q("SELECT id FROM projects LIMIT 1");

  const panel = page.locator("details", { hasText: "Imported models (" });
  // The Model tab's own "Imported models" view; the panel inside it may start closed.
  const openPanel = async () => {
    await page.goto(`${origin}/jobs/${jobId}/model`);
    await page.getByText("Imported models", { exact: true }).first().click();
    await panel.locator("summary").waitFor();
    if (
      !(await panel.getAttribute("open")) &&
      (await panel.getAttribute("open")) !== ""
    )
      await panel.locator("summary").click();
    await panel.getByText("IFC or GLB file").waitFor();
  };
  await openPanel();
  ok("the job's Model tab opens with the imported models panel");

  // A file that only claims to be an IFC: refused before anything is stored.
  const junk = path.join(work, "not-a-model.ifc");
  writeFileSync(junk, "this is not an IFC file\n".repeat(20));
  await panel.locator('input[type="file"]').setInputFiles(junk);
  await panel.getByLabel("New imported model name").fill("Not a model");
  await panel.getByRole("button", { name: "Upload model" }).click();
  await page
    .getByText(/do not match its \.ifc or \.glb extension/i)
    .first()
    .waitFor();
  assert.equal(
    (await q("SELECT COUNT(*) n FROM model_imports WHERE status='ready'"))[0].n,
    0
  );
  ok(
    "a file that is not an IFC is refused with a reason, and no model is made ready"
  );

  // A real IFC, through the same field.
  await openPanel();
  await panel.locator('input[type="file"]').setInputFiles(SAMPLE);
  await panel.getByLabel("New imported model name").fill("Shipping assembly");
  await panel.getByRole("button", { name: "Upload model" }).click();
  // The row itself is the proof: it appears, and leaves "processing" for "ready".
  await panel
    .getByText("Shipping assembly")
    .first()
    .waitFor({ timeout: 90000 });
  await panel.getByText(/ready/).first().waitFor({ timeout: 90000 });
  ok(
    "an IFC chosen in the screen uploads, is read in the browser and is indexed"
  );

  const [row] = await q(
    "SELECT name, format, status, elementCount, sizeBytes, sha256 FROM model_imports WHERE name='Shipping assembly'"
  );
  assert.ok(row, "the import was not recorded");
  assert.equal(row.format, "ifc");
  assert.equal(row.status, "ready");
  assert.ok(row.elementCount > 0, "no elements were indexed");
  assert.ok(row.sizeBytes > 1000);
  assert.match(row.sha256, /^[0-9a-f]{64}$/);
  ok(
    `the import is ready in the database with ${row.elementCount} elements and the file's checksum`
  );

  await panel.getByText("Shipping assembly").first().waitFor();
  await panel.getByText(/ready/).first().waitFor();
  await panel
    .getByText(new RegExp(`${row.elementCount} element`))
    .first()
    .waitFor();
  ok("the panel lists the model as ready with its element count");

  // Still there, and still ready, after a reload: nothing depended on the page that uploaded it.
  await openPanel();
  await panel.getByText("Shipping assembly").first().waitFor();
  assert.equal(
    (await q("SELECT COUNT(*) n FROM model_imports WHERE status='ready'"))[0].n,
    1
  );
  ok("the model is still listed and ready after the page is reloaded");
});
