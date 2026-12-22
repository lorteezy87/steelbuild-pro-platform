import { writeFileSync } from "node:fs";
import { degrees, PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fmtDate } from "@/lib/format";
import {
  buildExpensePdf,
  pdfMoney,
  wrapText,
  type ExpensePdfInput,
  type PdfExpense,
  type Receipt,
} from "./reportPdf";

const line = (id: number, over: Partial<PdfExpense> = {}): PdfExpense => ({
  id,
  expenseDate: "2026-12-08",
  projectCode: "26-006",
  projectName: "CAMI",
  codeName: "Fuel",
  vendor: "Shell",
  description: "Diesel for the lift",
  amount: 64.2,
  unit: null,
  quantity: null,
  unitRate: null,
  paidWith: "personal",
  receiptUrl: null,
  approvedByName: null,
  approvedOn: null,
  ...over,
});
const input = (over: Partial<ExpensePdfInput> = {}): ExpensePdfInput => ({
  company: { name: "FM Steel", lines: ["Phoenix, AZ"] },
  number: "ER-0007",
  title: "CAMI site week",
  purpose: "Stair 2 erection",
  employee: "Ana Ruiz",
  periodStart: "2026-12-07",
  periodEnd: "2026-12-13",
  stateLabel: "Awaiting approval",
  draft: false,
  submitted: "Dec 14, 2026",
  reimbursed: null,
  advance: 0,
  lines: [line(1)],
  checks: [],
  hidden: 0,
  receipts: new Map(),
  fmtDate: day => fmtDate(day, { year: true }),
  printedAt: "Dec 14, 2026",
  ...over,
});

async function receiptPdf(turns: number[], fields = false) {
  const doc = await PDFDocument.create();
  for (const turn of turns) {
    const page = doc.addPage([300, 500]);
    page.drawText(`UPRIGHT ${turn}`, { x: 40, y: 250, size: 24 });
    page.setRotation(degrees(turn));
    if (fields) {
      const box = doc.getForm().createTextField(`t${turn}`);
      box.setText("FILLED");
      box.addToPage(page, { x: 40, y: 100, width: 120, height: 24 });
    }
  }
  return doc.save();
}
async function textOf(bytes: Uint8Array) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages: string[] = [];
  const items: { str: string; transform: number[] }[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    items.push(content.items as never);
    pages.push(content.items.map(i => ("str" in i ? i.str : "")).join(" "));
  }
  return { pages, items };
}
const keep = (name: string, bytes: Uint8Array) =>
  process.env.PDF_OUT &&
  writeFileSync(`${process.env.PDF_OUT}/${name}.pdf`, bytes);

describe("expense report PDF", () => {
  it("states who, what, and what is owed", async () => {
    const { bytes } = await buildExpensePdf(
      input({
        advance: 100,
        reimbursed: "Dec 18, 2026 · Check 10442",
        lines: [
          line(1, {
            codeName: "Mileage",
            vendor: null,
            description: "Shop to site and back",
            unit: "mile",
            quantity: 148,
            unitRate: 0.76,
            amount: 112.48,
            approvedByName: "Pat Manager",
            approvedOn: "2026-12-15",
          }),
          line(2, { amount: 412.36, paidWith: "company", receiptUrl: "/r" }),
          line(3, { amount: 90 }),
        ],
        checks: [{ lineId: 3, kind: "receipt", text: "No receipt" }],
        receipts: null,
      })
    );
    keep("summary", bytes);
    const { pages } = await textOf(bytes);
    expect(pages).toHaveLength(1);
    for (const said of [
      "ER-0007",
      "FM Steel",
      "Ana Ruiz",
      "Dec 7, 2026 to Dec 13, 2026",
      "148 miles at $0.76",
      "$614.84",
      "-$412.36",
      "-$100.00",
      "Due to employee",
      "$102.48",
      "Line 3: No receipt",
      "On file",
      "Missing",
      "Pat Manager, Dec 15, 2026: 1 expense, $112.48",
      "Reimbursed Dec 18, 2026",
      "Page 1 of 1",
    ])
      expect(pages[0]).toContain(said);
  });

  it("puts each receipt on its own page, upright, numbered to its line", async () => {
    const receipts = new Map<number, Receipt>([
      [2, { kind: "pdf", bytes: await receiptPdf([0, 90, 180, 270], true) }],
      [3, { kind: "missing", reason: "it did not load" }],
      [4, { kind: "pdf", bytes: new Uint8Array([37, 80, 68, 70, 45, 1]) }],
    ]);
    const { bytes, unreadable } = await buildExpensePdf(
      input({
        lines: [1, 2, 3, 4].map(id =>
          line(id, { receiptUrl: id === 1 ? null : `/r${id}` })
        ),
        receipts,
      })
    );
    keep("receipts", bytes);
    expect(unreadable).toBe(2);
    const { pages, items } = await textOf(bytes);
    expect(pages).toHaveLength(7);
    expect(pages[1]).toContain("Receipt R1, page 1 of 4");
    expect(pages[1]).toContain("Line 2");
    expect(pages[1]).toContain("FILLED");
    expect(pages[5]).toContain("could not be placed");
    // The receipt's text runs the way the rotated page shows it, inside the paper.
    [0, 90, 180, 270].forEach((turn, i) => {
      const it = items[i + 1].find(x => x.str.startsWith("UPRIGHT"))!;
      const angle =
        (Math.atan2(it.transform[1], it.transform[0]) * 180) / Math.PI;
      expect(Math.round((angle + 360) % 360)).toBe((360 - turn) % 360);
      expect(it.transform[4]).toBeGreaterThan(40);
      expect(it.transform[4]).toBeLessThan(572);
      expect(it.transform[5]).toBeGreaterThan(46);
      expect(it.transform[5]).toBeLessThan(722);
    });
  });

  it("carries a long report over pages without losing a line", async () => {
    const lines = Array.from({ length: 60 }, (_, i) =>
      line(i + 1, {
        amount: 10.01,
        codeName: `Code ${i % 9}`,
        description: `Item ${i + 1} end`,
      })
    );
    lines[30].description = `${"long words here ".repeat(30)}ENDING`;
    lines[31].vendor = "X".repeat(200);
    const { bytes } = await buildExpensePdf(input({ lines, draft: true }));
    keep("long", bytes);
    const { pages } = await textOf(bytes);
    const all = pages.join(" ");
    for (let n = 1; n <= 60; n++)
      if (n !== 31) expect(all).toContain(`Item ${n} end`);
    expect(all).toContain("ENDING");
    expect(all).toContain("$600.60");
    expect(all).toContain("DRAFT - not submitted");
    expect(all).toContain("3 more");
    pages.forEach((p, i) =>
      expect(p).toContain(`Page ${i + 1} of ${pages.length}`)
    );
  });

  it("prints names and signs the built-in fonts lack without stopping", async () => {
    const { bytes } = await buildExpensePdf(
      input({
        employee: "José Núñez",
        title: "Rebar ≥ #5 建",
        purpose: "Line one\nLine two",
        hidden: 2,
        advance: 500,
      })
    );
    const { pages } = await textOf(bytes);
    expect(pages[0]).toContain("José Núñez");
    expect(pages[0]).toContain("2 expenses are on other jobs");
    expect(pages[0]).toContain("Owed to company");
  });

  it("formats and wraps", () => {
    expect(pdfMoney(-12.5)).toBe("-$12.50");
    expect(pdfMoney(1234567.891)).toBe("$1,234,567.89");
    expect(wrapText("aa bbbbbb c", 4, t => t.length)).toEqual([
      "aa",
      "bbbb",
      "bb c",
    ]);
  });
});
