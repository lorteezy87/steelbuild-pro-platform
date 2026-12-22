/**
 * End-to-end check of an expense report, in a real browser against the built app and a real MySQL.
 *
 *   save an expense with a photo receipt -> start a report that gathers it -> add mileage (priced from the
 *   code) and a PDF receipt on the report -> submit -> one line returned, corrected, sent again -> approve
 *   -> export the PDF with and without receipts and read it back -> mark reimbursed -> the screens fit a phone
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-expense-report.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { copyFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
const today = new Date().toISOString().slice(0, 10);

async function readPdf(file) {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)) })
    .promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    pages.push(items.map(i => i.str).join(" "));
  }
  return { pages, text: pages.join("\n").replace(/\s+/g, " ") };
}

const run = await startLocalApp("expense_report", {
  viewport: { width: 1280, height: 900 },
});
await run.check(async ({ page, q, ok, origin }) => {
  page.setDefaultTimeout(8000);
  const shot = async name => {
    if (!evidence) return;
    await page.waitForTimeout(600); // drawers and tabs finish moving
    await page.screenshot({
      path: path.join(evidence, `${name}.png`),
      fullPage: true,
    });
  };
  const drawer = () => page.getByRole("dialog");
  const choose = async (label, option) => {
    await drawer().getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option }).first().click();
  };
  const saveExpense = async () => {
    await drawer().getByRole("button", { name: "Save expense" }).click();
    await drawer().waitFor({ state: "detached" });
  };
  await q(
    "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(500,1,'26-006','CAMI','active')"
  );

  // ---- A receipt photographed on site ----
  const photo = Buffer.from(
    (
      await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 900;
        c.height = 1400;
        const x = c.getContext("2d");
        x.fillStyle = "#f7f5ee";
        x.fillRect(0, 0, 900, 1400);
        x.fillStyle = "#222";
        x.font = "bold 56px monospace";
        x.fillText("DESERT INN SUITES", 150, 160);
        x.font = "40px monospace";
        [
          "2 nights @ 129.00",
          "Tax          22.45",
          "TOTAL       280.45",
        ].forEach((t, i) => x.fillText(t, 150, 320 + i * 80));
        return c.toDataURL("image/webp", 0.9);
      })
    ).split(",")[1],
    "base64"
  );
  await page.goto(`${origin}/expenses`);
  await page.getByRole("button", { name: "Add expense" }).first().click();
  await choose("Job", /CAMI/);
  await choose("Expense code", "Lodging");
  await drawer()
    .getByLabel("Vendor", { exact: true })
    .fill("Desert Inn Suites");
  await drawer().getByLabel("Amount ($)", { exact: true }).fill("280.45");
  await drawer()
    .getByLabel("Receipt photo or PDF", { exact: true })
    .setInputFiles({
      name: "hotel.webp",
      mimeType: "image/webp",
      buffer: photo,
    });
  await saveExpense();
  ok("an expense is saved with a photographed receipt");

  // ---- The report ----
  await page.getByRole("button", { name: "New report" }).click();
  await drawer().getByLabel("Title", { exact: true }).fill("CAMI site visit");
  await drawer()
    .getByLabel("From", { exact: true })
    .fill(`${today.slice(0, 8)}01`);
  await drawer()
    .getByLabel("Business purpose", { exact: true })
    .fill("Anchor bolt survey and pre-erection meeting");
  await drawer()
    .getByLabel("Cash advance received ($)", { exact: true })
    .fill("100");
  await drawer()
    .getByText(/Add my 1 unsubmitted expense/)
    .waitFor();
  await shot("expense-report-1-new");
  await drawer().getByRole("button", { name: "Create report" }).click();
  await page
    .getByRole("heading", { name: /ER-0001 · CAMI site visit/ })
    .waitFor();
  await page.getByText("Desert Inn Suites").waitFor();
  ok("a report is started and gathers the loose expense in its dates");

  await page.getByRole("button", { name: "Add expense" }).click();
  await choose("Expense code", "Mileage");
  await drawer().getByLabel("Miles", { exact: true }).fill("212");
  await drawer()
    .getByLabel("Description", { exact: true })
    .fill("Shop to site and back");
  await drawer()
    .getByText(/161\.12/)
    .waitFor();
  await saveExpense();
  await page.getByText("212 miles at $0.76").waitFor();
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const t of ["Bolt supply invoice page 1", "Bolt supply invoice page 2"])
    pdf.addPage([612, 792]).drawText(t, { x: 60, y: 700, size: 20, font });
  await page.getByRole("button", { name: "Add expense" }).click();
  await choose("Expense code", "Bolts & Consumables");
  await drawer()
    .getByLabel("Vendor", { exact: true })
    .fill("Copper State Bolt");
  await drawer().getByLabel("Amount ($)", { exact: true }).fill("96.30");
  await choose("Paid with", /ompany card/);
  await drawer()
    .getByLabel("Receipt photo or PDF", { exact: true })
    .setInputFiles({
      name: "bolts.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await pdf.save()),
    });
  await saveExpense();
  await page.getByText("$537.87").waitFor(); // 280.45 + 161.12 + 96.30
  await page.getByText("$341.57").waitFor(); // less company card and the advance
  ok(
    "mileage is priced from the code; totals separate company card and advance"
  );

  await page.waitForLoadState("networkidle");
  await shot("expense-report-0-draft");

  // ---- Approval ----
  const submit = async () => {
    await page.getByRole("button", { name: "Submit report" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Submit report" })
      .click();
    await page.getByText("ER-0001 submitted.").first().waitFor();
  };
  await submit();
  await page.getByRole("button", { name: "Approve 3" }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Add expense" }).count(),
    0
  );
  await page
    .getByRole("row", { name: /Copper State/ })
    .getByRole("button", { name: "Reject" })
    .click();
  await drawer().getByRole("textbox").fill("Wrong job code");
  await drawer().getByRole("button", { name: "Reject" }).click();
  await page.getByText("Wrong job code").waitFor();
  await shot("expense-report-2-returned");
  ok(
    "a submitted report is locked, and one line can be returned with a reason"
  );
  await page.getByRole("button", { name: "Edit Copper State Bolt" }).click();
  await drawer()
    .getByLabel("Description", { exact: true })
    .fill("A325 7/8 x 3, replacement");
  await saveExpense();
  await submit();
  await page.getByRole("button", { name: "Approve 3" }).click();
  await page.getByRole("button", { name: "Mark reimbursed" }).waitFor();
  await page.waitForLoadState("networkidle");
  await shot("expense-report-3-approved");
  ok("the corrected line goes back in and the report is approved");

  // ---- The PDF ----
  const download = async option => {
    await page.getByRole("button", { name: "Export PDF" }).click();
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: option }).click(),
    ]);
    assert.match(file.suggestedFilename(), /^ER-0001.*\.pdf$/);
    const saved = await file.path();
    if (evidence && /receipts/.test(String(option)))
      copyFileSync(saved, path.join(evidence, "expense-report-sample.pdf"));
    await page.getByRole("button", { name: "Export PDF" }).waitFor();
    return readPdf(saved);
  };
  const full = await download(/With 2 receipts/);
  for (const words of [
    "ER-0001",
    "CAMI site visit",
    "Anchor bolt survey and pre-erection meeting",
    "Pat Manager",
    "Desert Inn Suites",
    "212",
    "537.87",
    "341.57",
    "Bolt supply invoice page 2",
  ])
    assert.ok(full.text.includes(words), `the PDF says "${words}"`);
  const brief = await download("Report only");
  assert.equal(full.pages.length, brief.pages.length + 3);
  ok(
    "the PDF carries the figures and all three receipt pages, or leaves them out"
  );

  // ---- Reimbursement ----
  await page.goto(`${origin}/approvals`);
  await page
    .getByRole("button", { name: /^Expenses/ })
    .or(page.getByRole("tab", { name: /^Expenses/ }))
    .first()
    .click();
  await page.getByText("Reports to reimburse", { exact: true }).click();
  await page.getByText("CAMI site visit").waitFor();
  await shot("expense-report-4-reimburse");
  await page.getByRole("button", { name: "Mark reimbursed" }).click();
  await drawer()
    .getByLabel("Check or payroll reference", { exact: true })
    .fill("PR 26-51");
  await drawer().getByRole("button", { name: "Mark reimbursed" }).click();
  await page.getByText("No reports waiting for reimbursement.").waitFor();
  const [row] = await q("SELECT paidOn,paidRef FROM expense_reports");
  assert.ok(row.paidOn);
  assert.equal(row.paidRef, "PR 26-51");
  ok("the approved report is marked reimbursed from the approvals page");

  await page.setViewportSize({ width: 375, height: 812 });
  for (const [url, words, name] of [
    ["/expenses/reports/1", "Desert Inn Suites", "5-phone-report"],
    ["/expenses?tab=reports", "CAMI site visit", "6-phone-list"],
  ]) {
    await page.goto(origin + url);
    await page.getByText(words).first().waitFor();
    await page.waitForLoadState("networkidle");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      ),
      false,
      `${url}: no sideways scroll at 375px`
    );
    await shot(`expense-report-${name}`);
  }
  ok("the screens fit a phone");
});
