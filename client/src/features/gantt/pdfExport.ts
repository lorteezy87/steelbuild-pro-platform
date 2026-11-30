/**
 * Draws the schedule as a PDF: real lines and text (it stays sharp at any zoom and the text can be
 * searched and copied), not a picture of the screen. `pdfLayout.ts` decides where everything goes.
 */
import type { PDFFont, RGB } from "pdf-lib";
import { getPdfLib } from "../drawings/pdf";
import {
  CELL_PAD,
  fit,
  HEAD_H,
  layoutSchedulePdf,
  MARGIN,
  PAPER,
  printable,
  ROW_H,
  TITLE_H,
  type PdfBar,
  type SchedulePdfInput,
} from "./pdfLayout";

export type SchedulePdfOptions = SchedulePdfInput & {
  /** "26-006 CAMI" */
  job: string;
  /** What narrows the sheet, in words: "Late only", 'Search "deck"'. Empty when nothing does. */
  showing: string;
  /** Printed in the footer, e.g. "Nov 30, 2026 7:55 AM". */
  printedAt: string;
};

const hex = (lib: Awaited<ReturnType<typeof getPdfLib>>, value: string): RGB =>
  lib.rgb(
    parseInt(value.slice(1, 3), 16) / 255,
    parseInt(value.slice(3, 5), 16) / 255,
    parseInt(value.slice(5, 7), 16) / 255
  );
/** `color` at `amount` over white: the light body of a bar behind its solid progress. */
const tint = (color: RGB, amount: number): RGB => ({
  ...color,
  red: 1 - (1 - color.red) * amount,
  green: 1 - (1 - color.green) * amount,
  blue: 1 - (1 - color.blue) * amount,
});

export async function buildSchedulePdf(
  options: SchedulePdfOptions
): Promise<Uint8Array> {
  const lib = await getPdfLib();
  const layout = layoutSchedulePdf(options);
  const doc = await lib.PDFDocument.create();
  const regular = await doc.embedFont(lib.StandardFonts.Helvetica);
  const bold = await doc.embedFont(lib.StandardFonts.HelveticaBold);
  doc.setTitle(printable(`${options.job} schedule`));
  doc.setCreator("SteelBuild Pro");

  const C = {
    ink: hex(lib, "#101828"),
    ink2: hex(lib, "#344054"),
    muted: hex(lib, "#5d6b7e"),
    rule: hex(lib, "#d5dae1"),
    soft: hex(lib, "#eef1f4"),
    bone: hex(lib, "#f5f6f8"),
    accent: hex(lib, "#3b6a9a"),
    red: hex(lib, "#b42318"),
    white: lib.rgb(1, 1, 1),
  };
  const tone = { normal: C.ink2, sequence: C.accent, late: C.red };
  const { paper, columns, chart } = layout;
  const H = paper.h;
  const bottom = (count: number) => chart.top + count * ROW_H;

  layout.pages.forEach((sheet, pageIndex) => {
    const page = doc.addPage([paper.w, paper.h]);
    // Everything below is given with y measured down from the top of the page.
    const rect = (
      x: number,
      y: number,
      w: number,
      h: number,
      color: RGB,
      border?: { color: RGB; width: number }
    ) =>
      page.drawRectangle({
        x,
        y: H - y - h,
        width: w,
        height: h,
        color,
        ...(border
          ? { borderColor: border.color, borderWidth: border.width }
          : {}),
      });
    const line = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      color: RGB,
      thickness = 0.5
    ) =>
      page.drawLine({
        start: { x: x1, y: H - y1 },
        end: { x: x2, y: H - y2 },
        color,
        thickness,
      });
    const text = (
      value: string,
      x: number,
      baseline: number,
      size: number,
      options: {
        font?: PDFFont;
        color?: RGB;
        width?: number;
        align?: "left" | "right" | "center";
      } = {}
    ) => {
      const font = options.font ?? regular;
      const measure = (t: string) => font.widthOfTextAtSize(t, size);
      const shown =
        options.width === undefined
          ? printable(value)
          : fit(printable(value), options.width, measure);
      if (!shown) return;
      const w = measure(shown);
      const at =
        options.align === "right" && options.width !== undefined
          ? x + options.width - w
          : options.align === "center" && options.width !== undefined
            ? x + (options.width - w) / 2
            : x;
      page.drawText(shown, {
        x: at,
        y: H - baseline,
        size,
        font,
        color: options.color ?? C.ink,
      });
    };

    {
      text(options.job, MARGIN, MARGIN + 16, 15, {
        font: bold,
        width: paper.w - MARGIN * 2 - 220,
      });
      text(
        [
          "Schedule",
          `${options.fmtDate(chart.first)} to ${options.fmtDate(chart.last)}`,
          `Data date ${options.fmtDate(options.today)}`,
          options.showing,
        ]
          .filter(Boolean)
          .join("   |   "),
        MARGIN,
        MARGIN + 32,
        8.5,
        { color: C.muted, width: paper.w - MARGIN * 2 - 120 }
      );
      text(
        `Page ${pageIndex + 1} of ${layout.pages.length}`,
        paper.w - MARGIN - 110,
        MARGIN + 16,
        8.5,
        { color: C.muted, width: 110, align: "right" }
      );
    }

    // Headings.
    const headTop = MARGIN + TITLE_H;
    const rowsBottom = bottom(Math.max(sheet.rows.length, 1));
    rect(MARGIN, headTop, paper.w - MARGIN * 2, HEAD_H, C.soft);
    const heading = (
      label: string,
      column: { x: number; w: number },
      align: "left" | "right" = "left"
    ) =>
      text(label, column.x + CELL_PAD, headTop + HEAD_H - 8, 7.5, {
        font: bold,
        color: C.ink2,
        width: column.w - CELL_PAD * 2,
        align,
      });
    heading("WBS", columns.wbs);
    heading("Task", columns.name);
    heading("Days", columns.days, "right");
    heading("Start", columns.start);
    heading("Finish", columns.finish);
    heading("%", columns.pct, "right");
    for (const tick of layout.bands.upper) {
      line(
        chart.x + tick.x,
        headTop,
        chart.x + tick.x,
        headTop + HEAD_H / 2,
        C.rule
      );
      text(tick.label, chart.x + tick.x + 3, headTop + 10, 7.5, {
        font: bold,
        color: C.ink2,
        width: tick.w - 4,
      });
    }
    line(
      chart.x,
      headTop + HEAD_H / 2,
      chart.x + chart.w,
      headTop + HEAD_H / 2,
      C.rule
    );
    for (const tick of layout.bands.lower) {
      line(
        chart.x + tick.x,
        headTop + HEAD_H / 2,
        chart.x + tick.x,
        headTop + HEAD_H,
        C.rule
      );
      text(tick.label, chart.x + tick.x + 2, headTop + HEAD_H - 4, 6.5, {
        color: C.muted,
        width: tick.w - 3,
      });
    }

    // Chart ground: weekends, then the lower band's lines carried down, then row rules.
    for (const strip of layout.weekends)
      rect(
        chart.x + strip.x,
        chart.top,
        strip.w,
        rowsBottom - chart.top,
        C.bone
      );
    for (const tick of layout.bands.lower)
      if (tick.x > 0)
        line(chart.x + tick.x, chart.top, chart.x + tick.x, rowsBottom, C.soft);
    sheet.rows.forEach((row, i) => {
      if (row.summary)
        rect(
          MARGIN,
          row.y,
          columns.pct.x + columns.pct.w - MARGIN,
          ROW_H,
          C.bone
        );
      line(
        MARGIN,
        row.y + ROW_H,
        paper.w - MARGIN,
        row.y + ROW_H,
        i === sheet.rows.length - 1 ? C.rule : C.soft
      );
    });
    line(MARGIN, chart.top, paper.w - MARGIN, chart.top, C.rule, 0.75);
    line(chart.x, headTop, chart.x, rowsBottom, C.rule, 0.75);
    if (layout.todayX !== null)
      line(
        chart.x + layout.todayX,
        chart.top,
        chart.x + layout.todayX,
        rowsBottom,
        C.accent,
        1
      );

    // Table.
    for (const row of sheet.rows) {
      const base = row.y + ROW_H - 4.5;
      const font = row.summary ? bold : regular;
      const cell = (
        value: string,
        column: { x: number; w: number },
        align: "left" | "right" = "left",
        indent = 0
      ) =>
        text(value, column.x + CELL_PAD + indent, base, 7.5, {
          font,
          width: column.w - CELL_PAD * 2 - indent,
          align,
          color: row.summary ? C.ink : C.ink2,
        });
      cell(row.wbs, columns.wbs);
      cell(row.name, columns.name, "left", Math.min(row.depth, 6) * 7);
      cell(row.days, columns.days, "right");
      cell(row.start, columns.start);
      cell(row.finish, columns.finish);
      cell(row.pct, columns.pct, "right");
    }

    // Baseline under the bars, then bars, then links on top.
    for (const row of sheet.rows)
      if (row.baseline)
        rect(
          chart.x + row.baseline.x,
          row.y + ROW_H - 4,
          row.baseline.w,
          2,
          C.rule
        );
    for (const row of sheet.rows) if (row.bar) drawBar(row.bar, row.y);
    function drawBar(bar: PdfBar, y: number) {
      const color = tone[bar.tone];
      const x = chart.x + bar.x;
      const mid = y + ROW_H / 2;
      const outline = bar.critical ? { color: C.red, width: 1 } : undefined;
      if (bar.kind === "milestone") {
        const r = 4;
        page.drawSvgPath(`M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`, {
          x,
          y: H - mid,
          color: bar.pct >= 100 ? color : C.white,
          borderColor: bar.critical ? C.red : color,
          borderWidth: 1,
        });
        return;
      }
      if (bar.kind === "summary") {
        // A bracket: a thin bar with a tooth at each end.
        rect(x, mid - 2.5, bar.w, 2.5, C.ink);
        const tooth = Math.min(3, bar.w / 2);
        page.drawSvgPath(`M 0 0 L ${tooth} 0 L 0 4 Z`, {
          x,
          y: H - mid,
          color: C.ink,
        });
        page.drawSvgPath(`M 0 0 L ${-tooth} 0 L 0 4 Z`, {
          x: x + bar.w,
          y: H - mid,
          color: C.ink,
        });
        return;
      }
      const h = 7;
      rect(
        x,
        mid - h / 2,
        bar.w,
        h,
        tint(color, 0.26),
        outline ?? { color, width: 0.5 }
      );
      if (bar.pct > 0) rect(x, mid - h / 2, (bar.w * bar.pct) / 100, h, color);
    }
    for (const link of sheet.links) {
      const color = link.driving ? C.red : C.muted;
      page.drawSvgPath(link.path, {
        x: chart.x,
        y: H - chart.top,
        borderColor: color,
        borderWidth: link.driving ? 0.9 : 0.6,
      });
      const d = link.pointsLeft ? 3 : -3;
      page.drawSvgPath(`M 0 0 L ${d} -1.8 L ${d} 1.8 Z`, {
        x: chart.x + link.tipX,
        y: H - (chart.top + link.tipY),
        color,
      });
    }

    // Footer: key on the left, when it was printed on the right.
    const footY = paper.h - MARGIN - 6;
    let fx = MARGIN;
    const key = (label: string, draw: (x: number) => number) => {
      fx += draw(fx) + 4;
      text(label, fx, footY, 7, { color: C.muted });
      fx += regular.widthOfTextAtSize(label, 7) + 14;
    };
    key("Planned, with progress filled", x => {
      rect(x, footY - 6, 18, 6, tint(C.ink2, 0.26), {
        color: C.ink2,
        width: 0.5,
      });
      rect(x, footY - 6, 9, 6, C.ink2);
      return 18;
    });
    key("Erection sequence", x => {
      rect(x, footY - 6, 18, 6, tint(C.accent, 0.26), {
        color: C.accent,
        width: 0.5,
      });
      rect(x, footY - 6, 9, 6, C.accent);
      return 18;
    });
    key("Late", x => {
      rect(x, footY - 6, 18, 6, tint(C.red, 0.26), {
        color: C.red,
        width: 0.5,
      });
      rect(x, footY - 6, 9, 6, C.red);
      return 18;
    });
    key("Summary", x => {
      rect(x, footY - 5, 18, 2.5, C.ink);
      return 18;
    });
    key("Milestone", x => {
      page.drawSvgPath("M 0 -4 L 4 0 L 0 4 L -4 0 Z", {
        x: x + 4,
        y: H - (footY - 3),
        color: C.white,
        borderColor: C.ink2,
        borderWidth: 1,
      });
      return 8;
    });
    if (options.baseline)
      key("Baseline", x => {
        rect(x, footY - 4, 18, 2, C.rule);
        return 18;
      });
    if (options.critical)
      key("Critical", x => {
        rect(x, footY - 6, 18, 6, C.white, { color: C.red, width: 1 });
        return 18;
      });
    if (layout.todayX !== null)
      key("Data date", x => {
        line(x + 1, footY - 7, x + 1, footY + 1, C.accent, 1);
        return 2;
      });
    text(
      `SteelBuild Pro   |   Printed ${options.printedAt}`,
      paper.w - MARGIN - 260,
      footY,
      7,
      {
        color: C.muted,
        width: 260,
        align: "right",
      }
    );
  });

  return doc.save();
}

export { PAPER };
