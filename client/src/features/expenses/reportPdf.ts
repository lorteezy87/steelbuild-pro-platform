/**
 * Draws an expense report as a letter-size PDF: a summary with what is owed, every expense, the approvals and
 * signature lines, then each receipt on its own page, numbered to match its expense. Real text and lines, so it
 * stays sharp and can be searched.
 */
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import {
  EXPENSE_UNITS,
  groupTotals,
  isExpenseUnit,
  receiptExpected,
  reportTotals,
  type ExpenseCheck,
} from "@shared/expenseReports";
import { getPdfLib } from "../drawings/pdf";
import { fit, printable } from "../gantt/pdfLayout";

export type PdfExpense = {
  id: number;
  expenseDate: string;
  projectCode: string | null;
  projectName: string;
  codeName: string | null;
  vendor: string | null;
  description: string | null;
  amount: number;
  unit: string | null;
  quantity: number | null;
  unitRate: number | null;
  paidWith: string;
  receiptUrl: string | null;
  approvedByName: string | null;
  approvedOn: string | null;
};
export type Receipt =
  | { kind: "image"; bytes: Uint8Array; type: "jpeg" | "png" }
  | { kind: "pdf"; bytes: Uint8Array }
  | { kind: "missing"; reason: string };

export type ExpensePdfInput = {
  company: { name: string; lines: string[] };
  logo?: { bytes: Uint8Array; type: "jpeg" | "png" } | null;
  number: string;
  title: string;
  purpose: string | null;
  employee: string;
  periodStart: string;
  periodEnd: string;
  stateLabel: string;
  /** Not sent in yet: printed across the heading so a draft is never paid by mistake. */
  draft: boolean;
  submitted: string | null;
  /** "Dec 18, 2026 · Check 10442 · recorded by Ana Ruiz" */
  reimbursed: string | null;
  advance: number;
  lines: PdfExpense[];
  checks: ExpenseCheck[];
  /** Expenses on jobs the reader does not review; the totals leave them out. */
  hidden: number;
  /** By expense id. Null: the PDF was asked for without receipts. */
  receipts: Map<number, Receipt> | null;
  fmtDate: (day: string) => string;
  printedAt: string;
};

const W = 612;
const H = 792;
const M = 40;
const INNER = W - M * 2;
const BOTTOM = H - 46;

export const pdfMoney = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Breaks text to a width; a single word too long for the line is broken too. */
export function wrapText(
  text: string,
  width: number,
  measure: (text: string) => number
): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next) <= width) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      while (measure(word) > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && measure(word.slice(0, n)) > width) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    if (line) out.push(line);
  }
  return out;
}

export async function buildExpensePdf(
  input: ExpensePdfInput
): Promise<{ bytes: Uint8Array; unreadable: number }> {
  const lib = await getPdfLib();
  const doc = await lib.PDFDocument.create();
  const regular = await doc.embedFont(lib.StandardFonts.Helvetica);
  const bold = await doc.embedFont(lib.StandardFonts.HelveticaBold);
  doc.setTitle(printable(`${input.number} ${input.title}`));
  doc.setAuthor(printable(input.employee));
  doc.setCreator("SteelBuild Pro");
  const hex = (v: string): RGB =>
    lib.rgb(
      parseInt(v.slice(1, 3), 16) / 255,
      parseInt(v.slice(3, 5), 16) / 255,
      parseInt(v.slice(5, 7), 16) / 255
    );
  const C = {
    ink: hex("#101828"),
    ink2: hex("#344054"),
    muted: hex("#5d6b7e"),
    rule: hex("#d5dae1"),
    soft: hex("#eef1f4"),
    red: hex("#b42318"),
  };

  let page: PDFPage = doc.addPage([W, H]);
  let y = M;
  type TextOptions = {
    font?: PDFFont;
    color?: RGB;
    width?: number;
    align?: "left" | "right";
  };
  // y runs down from the top of the page.
  const text = (
    value: string,
    x: number,
    baseline: number,
    size: number,
    o: TextOptions = {}
  ) => {
    const font = o.font ?? regular;
    const measure = (t: string) => font.widthOfTextAtSize(t, size);
    const shown =
      o.width === undefined
        ? printable(value)
        : fit(printable(value), o.width, measure);
    if (!shown) return;
    page.drawText(shown, {
      x:
        o.align === "right" && o.width !== undefined
          ? x + o.width - measure(shown)
          : x,
      y: H - baseline,
      size,
      font,
      color: o.color ?? C.ink,
    });
  };
  const rule = (
    at: number,
    x = M,
    w = INNER,
    color = C.rule,
    thickness = 0.6
  ) =>
    page.drawLine({
      start: { x, y: H - at },
      end: { x: x + w, y: H - at },
      color,
      thickness,
    });
  const band = (at: number, h: number, x = M, w = INNER) =>
    page.drawRectangle({
      x,
      y: H - at - h,
      width: w,
      height: h,
      color: C.soft,
    });
  const wrap = (value: string, width: number, size: number, font = regular) =>
    wrapText(printableLines(value), width, t =>
      font.widthOfTextAtSize(t, size)
    );

  const newPage = () => {
    page = doc.addPage([W, H]);
    y = M;
    text(`${input.number}  ${input.title}`, M, y + 9, 9, {
      font: bold,
      width: INNER - 180,
    });
    text(input.employee, W - M - 170, y + 9, 9, {
      color: C.muted,
      width: 170,
      align: "right",
    });
    rule(y + 16);
    y += 28;
  };
  const room = (h: number) => {
    if (y + h > BOTTOM) {
      newPage();
      return true;
    }
    return false;
  };
  const heading = (label: string, keep = 40) => {
    room(20 + keep);
    text(label, M, y + 10, 10.5, { font: bold });
    y += 17;
  };

  /* ---------------- Letterhead ---------------- */
  let left = M;
  if (input.logo) {
    try {
      const image =
        input.logo.type === "png"
          ? await doc.embedPng(input.logo.bytes)
          : await doc.embedJpg(input.logo.bytes);
      const size = image.scaleToFit(96, 44);
      page.drawImage(image, { x: M, y: H - M - size.height, ...size });
      left = M + size.width + 12;
    } catch {
      // A logo that cannot be read is no reason to refuse the report.
    }
  }
  const nameWidth = W - M - 190 - left;
  text(input.company.name, left, M + 13, 13, { font: bold, width: nameWidth });
  input.company.lines
    .slice(0, 3)
    .forEach((l, i) =>
      text(l, left, M + 25 + i * 10, 8, { color: C.muted, width: nameWidth })
    );
  text("Expense report", W - M - 180, M + 14, 15, {
    font: bold,
    width: 180,
    align: "right",
  });
  text(input.number, W - M - 180, M + 29, 11, {
    color: C.ink2,
    width: 180,
    align: "right",
  });
  text(
    input.draft ? "DRAFT - not submitted" : input.stateLabel,
    W - M - 180,
    M + 43,
    9,
    {
      font: bold,
      color: input.draft ? C.red : C.ink2,
      width: 180,
      align: "right",
    }
  );
  y = M + 56;
  rule(y, M, INNER, C.ink, 1);
  y += 10;

  /* ---------------- Who, when, why ---------------- */
  const facts: [string, string][] = [
    ["Employee", input.employee],
    [
      "Period",
      `${input.fmtDate(input.periodStart)} to ${input.fmtDate(input.periodEnd)}`,
    ],
    ["Submitted", input.submitted ?? "Not submitted"],
  ];
  facts.forEach(([label, value], i) => {
    const x = M + (INNER / 3) * i;
    text(label, x, y + 8, 7.5, { color: C.muted });
    text(value, x, y + 20, 10, { font: bold, width: INNER / 3 - 10 });
  });
  y += 32;
  const about = wrap(
    [input.title, input.purpose].filter(Boolean).join(". "),
    INNER,
    9.5
  ).slice(0, 6);
  text("Report and business purpose", M, y + 8, 7.5, { color: C.muted });
  about.forEach((l, i) => text(l, M, y + 20 + i * 12, 9.5));
  y += 24 + about.length * 12;
  if (input.hidden) {
    text(
      `Part of the report: ${input.hidden} expense${input.hidden === 1 ? " is" : "s are"} on other jobs and not included in these totals.`,
      M,
      y + 6,
      9,
      { font: bold, color: C.red, width: INNER }
    );
    y += 16;
  }

  /* ---------------- Totals ---------------- */
  const totals = reportTotals(input.lines, input.advance);
  const groups = (rows: { name: string; amount: number }[]) =>
    rows.length > 7
      ? [
          ...rows.slice(0, 6),
          {
            name: `${rows.length - 6} more`,
            amount: reportTotals(
              rows.slice(6).map(r => ({ amount: r.amount, paidWith: "" })),
              0
            ).total,
          },
        ]
      : rows;
  const colW = (INNER - 32) / 3;
  const blocks: { label: string; rows: { name: string; amount: number }[] }[] =
    [
      {
        label: "By expense code",
        rows: groups(groupTotals(input.lines, l => l.codeName ?? "No code")),
      },
      {
        label: "By job",
        rows: groups(
          groupTotals(input.lines, l =>
            [l.projectCode, l.projectName].filter(Boolean).join(" ")
          )
        ),
      },
      {
        label: "Reimbursement",
        rows: [
          { name: "Total expenses", amount: totals.total },
          ...(totals.company
            ? [{ name: "Less company card", amount: -totals.company }]
            : []),
          ...(input.advance
            ? [{ name: "Less cash advance", amount: -input.advance }]
            : []),
        ],
      },
    ];
  const deepest = Math.max(...blocks.map(b => b.rows.length));
  const blockH = 20 + deepest * 13 + 26;
  room(blockH);
  blocks.forEach((b, i) => {
    const x = M + i * (colW + 16);
    text(b.label, x, y + 10, 8.5, { font: bold, color: C.ink2 });
    rule(y + 15, x, colW);
    b.rows.forEach((r, n) => {
      text(r.name, x, y + 27 + n * 13, 8.5, { width: colW - 66 });
      text(pdfMoney(r.amount), x + colW - 62, y + 27 + n * 13, 8.5, {
        width: 62,
        align: "right",
      });
    });
    if (i === 2) {
      const at = y + 20 + b.rows.length * 13;
      band(at, 20, x, colW);
      text(
        totals.due < 0 ? "Owed to company" : "Due to employee",
        x + 5,
        at + 13.5,
        9,
        { font: bold }
      );
      text(pdfMoney(Math.abs(totals.due)), x + colW - 77, at + 13.5, 10, {
        font: bold,
        width: 72,
        align: "right",
      });
    }
  });
  y += blockH + 6;

  /* ---------------- Expenses ---------------- */
  const cols = [
    { key: "n", label: "#", w: 20 },
    { key: "date", label: "Date", w: 58 },
    { key: "job", label: "Job", w: 52 },
    { key: "code", label: "Code", w: 80 },
    { key: "details", label: "Vendor and description", w: 166 },
    { key: "paid", label: "Paid with", w: 52 },
    { key: "receipt", label: "Receipt", w: 44 },
    { key: "amount", label: "Amount", w: 60 },
  ].reduce<{ key: string; label: string; w: number; x: number }[]>(
    (all, c) => [
      ...all,
      { ...c, x: all.length ? all.at(-1)!.x + all.at(-1)!.w : M },
    ],
    []
  );
  const tableHead = () => {
    band(y, 16);
    for (const c of cols)
      text(c.label, c.x + 3, y + 11, 7.5, {
        font: bold,
        color: C.ink2,
        width: c.w - 6,
        align: c.key === "amount" ? "right" : "left",
      });
    y += 16;
  };
  const numbered = new Map<number, number>();
  if (input.receipts)
    for (const l of input.lines)
      if (l.receiptUrl) numbered.set(l.id, numbered.size + 1);

  heading("Expenses", 60);
  tableHead();
  input.lines.forEach((l, i) => {
    const size = 8.5;
    const count =
      isExpenseUnit(l.unit) && l.quantity && l.unitRate
        ? `${l.quantity.toLocaleString("en-US")} ${l.quantity === 1 ? EXPENSE_UNITS[l.unit].one : EXPENSE_UNITS[l.unit].many} at $${l.unitRate.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
        : "";
    const cells: Record<string, string[]> = {
      n: [String(i + 1)],
      date: [input.fmtDate(l.expenseDate)],
      job: wrap(l.projectCode || l.projectName, 46, size).slice(0, 3),
      code: wrap(l.codeName ?? "No code", 74, size).slice(0, 3),
      details: [
        ...(l.vendor ? wrap(l.vendor, 160, size, bold) : []),
        ...(count ? [count] : []),
        ...(l.description ? wrap(l.description, 160, size) : []),
      ],
      paid: [l.paidWith === "company" ? "Company" : "Personal"],
      receipt: [
        numbered.has(l.id)
          ? `R${numbered.get(l.id)}`
          : l.receiptUrl
            ? "On file"
            : receiptExpected(l)
              ? "Missing"
              : "-",
      ],
      amount: [pdfMoney(l.amount)],
    };
    const vendorLines = l.vendor ? wrap(l.vendor, 160, size, bold).length : 0;
    // A very long description runs on to the next page instead of off this one.
    const deep = Math.max(...Object.values(cells).map(c => c.length), 1);
    let from = 0;
    while (from < deep) {
      let fits = Math.floor((BOTTOM - y - 8) / 11);
      if (fits < Math.min(3, deep - from)) {
        newPage();
        tableHead();
        fits = Math.floor((BOTTOM - y - 8) / 11);
      }
      const n = Math.min(fits, deep - from);
      for (const c of cols)
        cells[c.key].slice(from, from + n).forEach((v, k) =>
          text(v, c.x + 3, y + 11 + k * 11, size, {
            width: c.w - 6,
            align: c.key === "amount" ? "right" : "left",
            font:
              c.key === "details" && from + k < vendorLines ? bold : regular,
            color: v === "Missing" && c.key === "receipt" ? C.red : C.ink,
          })
        );
      y += n * 11 + 6;
      from += n;
    }
    rule(y);
  });
  room(20);
  text("Total", M + 3, y + 13, 9, { font: bold });
  text(pdfMoney(totals.total), W - M - 103, y + 13, 9.5, {
    font: bold,
    width: 100,
    align: "right",
  });
  y += 28;

  /* ---------------- To note ---------------- */
  if (input.checks.length) {
    const order = new Map(input.lines.map((l, i) => [l.id, i + 1]));
    heading("To note", 14);
    for (const c of input.checks) {
      const row = wrap(
        `${c.lineId === null ? "" : `Line ${order.get(c.lineId)}: `}${c.text}`,
        INNER,
        8.5
      );
      room(row.length * 11 + 2);
      row.forEach((l, k) => text(l, M, y + 9 + k * 11, 8.5, { color: C.ink2 }));
      y += row.length * 11 + 2;
    }
    y += 10;
  }

  /* ---------------- Approvals and signatures ---------------- */
  const approvals = groupTotals(
    input.lines.filter(l => l.approvedByName),
    l =>
      `${l.approvedByName}${l.approvedOn ? `, ${input.fmtDate(l.approvedOn)}` : ""}`
  );
  if (approvals.length || input.reimbursed) {
    heading("Approved in SteelBuild Pro", 14);
    for (const a of approvals) {
      room(13);
      text(
        `${a.name}: ${a.count} expense${a.count === 1 ? "" : "s"}, ${pdfMoney(a.amount)}`,
        M,
        y + 9,
        9,
        { width: INNER }
      );
      y += 13;
    }
    if (input.reimbursed) {
      room(13);
      text(`Reimbursed ${input.reimbursed}`, M, y + 9, 9, { width: INNER });
      y += 13;
    }
    y += 10;
  }
  room(78);
  text(
    "I certify that these expenses are correct and were for company business.",
    M,
    y + 9,
    8.5,
    { color: C.ink2 }
  );
  ["Employee", "Approved by", "Accounting"].forEach((label, i) => {
    const x = M + i * (colW + 16);
    rule(y + 50, x, colW, C.ink2);
    text(label, x, y + 61, 8, { color: C.muted });
    text("Date", x + colW - 60, y + 61, 8, { color: C.muted });
  });

  /* ---------------- Receipts ---------------- */
  let unreadable = 0;
  const top = M + 30;
  const frame = { w: INNER, h: BOTTOM - top - 4 };
  for (const [i, l] of input.lines.entries()) {
    const n = numbered.get(l.id);
    if (!n) continue;
    const receipt = input.receipts!.get(l.id) ?? {
      kind: "missing" as const,
      reason: "it did not load",
    };
    const start = (part = "") => {
      page = doc.addPage([W, H]);
      const label = `Receipt R${n}${part}`;
      const after = bold.widthOfTextAtSize(label, 11) + 14;
      text(label, M, M + 9, 11, { font: bold });
      text(
        [
          `Line ${i + 1}`,
          input.fmtDate(l.expenseDate),
          l.vendor ?? l.codeName ?? "",
          l.projectCode ?? l.projectName,
        ]
          .filter(Boolean)
          .join("  |  "),
        M + after,
        M + 9,
        9,
        { color: C.ink2, width: INNER - after - 84 }
      );
      text(pdfMoney(l.amount), W - M - 76, M + 9, 10, {
        font: bold,
        width: 76,
        align: "right",
      });
      rule(M + 17);
    };
    try {
      if (receipt.kind === "missing") throw new Error(receipt.reason);
      if (receipt.kind === "image") {
        const image =
          receipt.type === "png"
            ? await doc.embedPng(receipt.bytes)
            : await doc.embedJpg(receipt.bytes);
        start();
        const k = Math.min(frame.w / image.width, frame.h / image.height, 1.5);
        page.drawImage(image, {
          x: M + (frame.w - image.width * k) / 2,
          y: H - top - image.height * k,
          width: image.width * k,
          height: image.height * k,
        });
      } else {
        const source = await lib.PDFDocument.load(receipt.bytes);
        // Filled boxes and stamps are drawn separately from the page; without this they would vanish.
        try {
          source.getForm().flatten();
        } catch {
          // No form, or one that cannot be flattened: the page itself is still copied.
        }
        const pages = source.getPages();
        // All read first, so a bad page does not leave half a receipt behind.
        const embedded = [];
        for (const p of pages) {
          const box = p.getCropBox();
          embedded.push({
            art: await doc.embedPage(p, {
              left: box.x,
              bottom: box.y,
              right: box.x + box.width,
              top: box.y + box.height,
            }),
            turn: (((p.getRotation().angle % 360) + 360) % 360) as number,
          });
        }
        // Nothing is read until it is embedded: do it now, where a failure is still caught.
        for (const e of embedded) await e.art.embed();
        embedded.forEach(({ art, turn }, k) => {
          start(
            embedded.length > 1 ? `, page ${k + 1} of ${embedded.length}` : ""
          );
          const side = turn === 90 || turn === 270;
          const w = side ? art.height : art.width;
          const h = side ? art.width : art.height;
          const scale = Math.min(frame.w / w, frame.h / h, 1.5);
          const x0 = M + (frame.w - w * scale) / 2;
          const y0 = H - top - h * scale;
          // A page's own rotation is lost when it is embedded: turn it back upright (clockwise).
          page.drawPage(art, {
            xScale: scale,
            yScale: scale,
            rotate: lib.degrees(-turn),
            x: x0 + (turn === 180 || turn === 270 ? w * scale : 0),
            y: y0 + (turn === 90 || turn === 180 ? h * scale : 0),
          });
        });
      }
    } catch (error) {
      unreadable++;
      start();
      const why = error instanceof Error ? error.message : "";
      text("This receipt could not be placed in the PDF.", M, top + 20, 11, {
        font: bold,
        color: C.red,
      });
      wrap(
        `${/encrypt/i.test(why) ? "It is a protected PDF. " : ""}Open it from the expense in SteelBuild Pro and attach it separately.`,
        INNER,
        9.5
      ).forEach((v, k) => text(v, M, top + 38 + k * 12, 9.5));
    }
  }

  /* ---------------- Footer ---------------- */
  const all = doc.getPages();
  all.forEach((p, i) => {
    page = p;
    rule(H - 34);
    text(`${input.number}  |  Printed ${input.printedAt}`, M, H - 23, 8, {
      color: C.muted,
      width: INNER - 100,
    });
    text(`Page ${i + 1} of ${all.length}`, W - M - 90, H - 23, 8, {
      color: C.muted,
      width: 90,
      align: "right",
    });
  });
  return { bytes: await doc.save(), unreadable };
}

/** Characters the built-in fonts lack are swapped line by line, keeping the breaks. */
function printableLines(value: string) {
  return value.split(/\r?\n/).map(printable).join("\n");
}
