/**
 * End-to-end check of filing a job's documents in folders, in a real browser against the built app and a
 * real MySQL. Everything is done through the screen; what landed is read from the database.
 *
 *   make a folder and a subfolder -> upload a document into the subfolder -> a duplicate folder name is refused
 *   -> move the document with the Move dialog -> rename a folder -> search finds it from any folder
 *   -> remove a folder: its contents move up, nothing is deleted -> the screen fits a phone
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-documents.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
const run = await startLocalApp("documents");
await run.check(async ({ page, api, q, ok, origin, work }) => {
  const today = new Date().toISOString().slice(0, 10);
  await api.projects.create.mutate({
    code: "26-401",
    name: "Folder Check",
    startDate: today,
    template: "erection",
    sequenceCount: 1,
  });
  await q("UPDATE projects SET state='active'");
  const [{ id: jobId }] = await q("SELECT id FROM projects LIMIT 1");
  const folder = async name =>
    (
      await q("SELECT id, parentId FROM document_folders WHERE name=?", [name])
    )[0];
  const newFolder = async name => {
    await page.getByLabel("Folder name").fill(name);
    await page.getByRole("button", { name: "Create folder" }).click();
  };

  await page.goto(`${origin}/jobs/${jobId}/documents`);
  await page.getByText("No documents on this job yet").waitFor();
  ok(
    "the Documents tab opens empty, with a way to upload and to make a folder"
  );

  // A folder, then a folder inside it.
  await page.getByRole("button", { name: "New folder" }).first().click();
  await newFolder("Drawings");
  await page.locator('tr[data-folder="Drawings"]').waitFor();
  await page
    .locator('tr[data-folder="Drawings"] button', { hasText: "Drawings" })
    .click();
  await page.getByText("This folder is empty").waitFor();
  await page.getByRole("button", { name: "New folder" }).first().click();
  await newFolder("Erection");
  await page.locator('tr[data-folder="Erection"]').waitFor();
  const drawings = await folder("Drawings"),
    erection = await folder("Erection");
  assert.equal(drawings.parentId, null);
  assert.equal(erection.parentId, drawings.id);
  ok("a folder and a subfolder are created from the screen and stored nested");

  // The same name beside it is refused, with the reason under the field.
  await page.getByRole("button", { name: "New folder" }).first().click();
  await newFolder("erection");
  await page.getByText('A folder named "erection" is already here.').waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
  assert.equal((await q("SELECT COUNT(*) n FROM document_folders"))[0].n, 2);
  ok(
    "a second folder with the same name in the same place is refused with the reason"
  );

  // Upload into the open subfolder.
  await page
    .locator('tr[data-folder="Erection"] button', { hasText: "Erection" })
    .click();
  await page.getByText("This folder is empty").waitFor();
  const file = path.join(work, "E-101.txt");
  writeFileSync(file, "Erection plan, level 2\n");
  await page.getByRole("button", { name: "Upload document" }).first().click();
  await page.getByText("Goes in Drawings / Erection.").waitFor();
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.getByText("Document uploaded").waitFor();
  const [doc] = await q("SELECT id, name, folderId FROM documents");
  assert.equal(doc.name, "E-101");
  assert.equal(doc.folderId, erection.id);
  await page.keyboard.press("Escape");
  await page.locator('tr[data-document="E-101"]').waitFor();
  ok("a document uploaded while a folder is open is filed in that folder");

  // Move it with the Move dialog.
  await page.getByRole("button", { name: "Move E-101" }).click();
  await page
    .getByRole("radio", { name: /Drawings/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Move here" }).click();
  await page.getByText("Moved 1 document to Drawings").waitFor();
  assert.equal(
    (await q("SELECT folderId FROM documents"))[0].folderId,
    drawings.id
  );
  await page
    .locator('tr[data-document="E-101"]')
    .waitFor({ state: "detached" });
  ok(
    "the Move dialog files the document in another folder, and it leaves the list it was in"
  );

  // Search finds it from wherever you are, and says where it is.
  await page.getByPlaceholder("Search all folders").fill("e-101");
  await page
    .locator('tr[data-document="E-101"]')
    .getByText("in Drawings")
    .waitFor();
  await page.getByPlaceholder("Search all folders").fill("");
  ok("search looks through every folder and shows where the document is filed");

  // Rename from the folder's menu.
  await page.getByRole("button", { name: "Documents" }).first().click();
  await page
    .getByRole("button", { name: "Actions for folder Drawings" })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Folder name").fill("Drawings 2026");
  await page.getByRole("button", { name: "Rename folder" }).click();
  await page.locator('tr[data-folder="Drawings 2026"]').waitFor();
  assert.ok(await folder("Drawings 2026"));
  ok("a folder is renamed from its menu");

  // Remove the folder: what is in it moves up, nothing is deleted.
  await page
    .getByRole("button", { name: "Actions for folder Drawings 2026" })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Remove folder" }).click();
  await page.getByText('Remove the folder "Drawings 2026"?').waitFor();
  await page
    .getByText(/1 document and 1 folder in it move to Top level/)
    .waitFor();
  await page.getByRole("button", { name: "Remove folder" }).click();
  await page.locator('tr[data-document="E-101"]').waitFor();
  await page.locator('tr[data-folder="Erection"]').waitFor();
  const left = await q("SELECT name, parentId FROM document_folders");
  assert.deepEqual(
    left.map(f => [f.name, f.parentId]),
    [["Erection", null]]
  );
  const [after] = await q("SELECT folderId, isDeleted FROM documents");
  assert.equal(after.folderId, null);
  assert.equal(after.isDeleted, 0);
  ok(
    "removing a folder asks first, names what moves, and moves its document and subfolder up"
  );

  if (evidence)
    await page.screenshot({ path: path.join(evidence, "documents-1280.png") });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await page.locator('tr[data-folder="Erection"]').waitFor();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  if (evidence)
    await page.screenshot({ path: path.join(evidence, "documents-375.png") });
  assert.ok(overflow <= 1, `the page is ${overflow}px wider than a phone`);
  await page
    .locator('tr[data-folder="Erection"] button', { hasText: "Erection" })
    .click();
  await page
    .getByRole("navigation", { name: "Folder path" })
    .getByText("Erection")
    .waitFor();
  ok(
    "on a phone the folders are in the list with a path to get back, and nothing scrolls sideways"
  );
});
