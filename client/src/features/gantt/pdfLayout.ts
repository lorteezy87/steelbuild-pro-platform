/**
 * Where everything goes on the printed schedule. Pure arithmetic: no PDF library, no browser, no
 * user preferences, so it can be tested on its own. `pdfExport.ts` draws what this returns.
 *
 * The sheet is the screen's schedule on paper: the same rows in the same order (filters, search and
 * collapsed groups included), a task table on the left and the bar chart on the right. The chart is
 * scaled so the whole date range fits the page width; rows continue on as many pages as they need,
 * with the headings repeated.
 *
 * Units are PDF points (72 to the inch). y runs DOWN from the top of the page here, as on screen;
 * the drawing code flips it.
 */
import { addDays, diffDays, parseDay } from "@/lib/format";
import {
  barGeometry,
  roundedOrthogonal,
  type BarGeometry,
  type Dependency,
  type GanttTask,
  type TaskRow,
} from "./model";

export const PAPER = {
  /** 11 x 17 in, landscape. The usual size for a posted schedule. */
  tabloid: { w: 1224, h: 792, label: "11 x 17" },
  letter: { w: 792, h: 612, label: "Letter" },
} as const;
export type PaperSize = keyof typeof PAPER;

export const MARGIN = 28;
export const TITLE_H = 46;
export const HEAD_H = 28;
export const FOOT_H = 24;
export const ROW_H = 15;

/** wbs · task · days · start · finish · % */
const FIXED = { wbs: 44, days: 30, start: 50, finish: 50, pct: 28 };
const PAD = 3;

export type Tone = "normal" | "sequence" | "late";
export type PdfBar = {
  kind: "bar" | "milestone" | "summary";
  x: number;
  w: number;
  /** 0–100 */
  pct: number;
  tone: Tone;
  critical: boolean;
};
export type PdfRow = {
  taskId: number;
  /** Top of the row. */
  y: number;
  depth: number;
  summary: boolean;
  wbs: string;
  name: string;
  days: string;
  start: string;
  finish: string;
  pct: string;
  bar: PdfBar | null;
  baseline: { x: number; w: number } | null;
};
export type PdfLink = {
  /** SVG path, relative to the chart's top-left corner on its page. */
  path: string;
  /** Tip of the arrowhead and the way it points. */
  tipX: number;
  tipY: number;
  pointsLeft: boolean;
  driving: boolean;
};
export type PdfTick = { x: number; w: number; label: string };
export type PdfPage = { rows: PdfRow[]; links: PdfLink[] };
export type SchedulePdfLayout = {
  paper: { w: number; h: number };
  /** Left edge and width of each table column. */
  columns: Record<
    "wbs" | "name" | "days" | "start" | "finish" | "pct",
    { x: number; w: number }
  >;
  chart: { x: number; w: number; top: number; first: string; last: string };
  dayWidth: number;
  /** Upper and lower heading bands over the chart. */
  bands: { upper: PdfTick[]; lower: PdfTick[] };
  /** Left edge and width of each Saturday/Sunday strip; empty when a day is too thin to show. */
  weekends: { x: number; w: number }[];
  /** x of today's line, or null when today is outside the range. */
  todayX: number | null;
  rowsPerPage: number;
  pages: PdfPage[];
};

export type SchedulePdfInput = {
  rows: TaskRow[];
  dependencies: Dependency[];
  /** Baseline dates by task, or null when the baseline is not shown. */
  baseline: Map<
    number,
    { startDate: string | null; finishDate: string | null }
  > | null;
  today: string;
  /** Mark critical tasks and driving links, as the screen's Critical toggle does. */
  critical: boolean;
  links: boolean;
  paper: PaperSize;
  isLate: (task: GanttTask) => boolean;
  isTbd: (task: GanttTask) => boolean;
  fmtDate: (day: string) => string;
  /** First day of the week holding `day`, by the user's setting. */
  weekStart: (day: string) => string;
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const nextMonth = (day: string) => {
  const d = parseDay(day);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
};
const yearStart = (day: string) => `${day.slice(0, 4)}-01-01`;
const nextYear = (day: string) => `${Number(day.slice(0, 4)) + 1}-01-01`;

/** Ticks from `first` to `last`, each clipped to the range. */
function ticks(
  first: string,
  last: string,
  dayWidth: number,
  startOf: (day: string) => string,
  next: (day: string) => string,
  label: (day: string, width: number) => string
): PdfTick[] {
  const out: PdfTick[] = [];
  const end = addDays(last, 1);
  for (let at = startOf(first), n = 0; at < end && n < 2000; n++) {
    const to = next(at);
    const from = at < first ? first : at;
    const until = to > end ? end : to;
    const w = diffDays(from, until) * dayWidth;
    out.push({
      x: diffDays(first, from) * dayWidth,
      w,
      label: label(at, w),
    });
    at = to;
  }
  return out;
}

/**
 * The screen's link routing (model.dependencyPath) at print size: the first letter of the type picks
 * the side it leaves, the second the side it arrives. Clear of each other it takes one turn; when
 * the bars overlap it steps between the rows and comes around.
 */
function linkPath(
  type: string,
  from: BarGeometry,
  fromY: number,
  to: BarGeometry,
  toY: number
) {
  const sourceFinish = type[0] !== "S";
  const targetFinish = type[1] === "F";
  const sx = sourceFinish ? from.finishX : from.startX;
  const tx = targetFinish ? to.finishX : to.startX;
  const gap = 5;
  let points: [number, number][];
  if (sourceFinish === targetFinish) {
    const turn = sourceFinish ? Math.max(sx, tx) + gap : Math.min(sx, tx) - gap;
    points = [
      [sx, fromY],
      [turn, fromY],
      [turn, toY],
      [tx, toY],
    ];
  } else if (
    fromY !== toY &&
    (sourceFinish ? tx - sx >= gap * 2 : sx - tx >= gap * 2)
  ) {
    const turn = sx + (sourceFinish ? gap : -gap);
    points = [
      [sx, fromY],
      [turn, fromY],
      [turn, toY],
      [tx, toY],
    ];
  } else {
    const turn = sx + (sourceFinish ? gap : -gap);
    const enter = tx + (targetFinish ? gap : -gap);
    const middle = fromY + (toY > fromY ? ROW_H / 2 : -ROW_H / 2);
    points = [
      [sx, fromY],
      [turn, fromY],
      [turn, middle],
      [enter, middle],
      [enter, toY],
      [tx, toY],
    ];
  }
  return roundedOrthogonal(points, 2.5);
}

const num = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(1);

export function layoutSchedulePdf(input: SchedulePdfInput): SchedulePdfLayout {
  const paper = PAPER[input.paper];
  const inner = paper.w - MARGIN * 2;

  // Table: fixed columns; the task name takes the rest of the table (330 to 430 pt wide).
  const fixed = FIXED.wbs + FIXED.days + FIXED.start + FIXED.finish + FIXED.pct;
  const tableW = Math.round(Math.min(430, Math.max(330, inner * 0.42)));
  const nameW = tableW - fixed;
  let x = MARGIN;
  const col = (w: number) => {
    const c = { x, w };
    x += w;
    return c;
  };
  const columns = {
    wbs: col(FIXED.wbs),
    name: col(nameW),
    days: col(FIXED.days),
    start: col(FIXED.start),
    finish: col(FIXED.finish),
    pct: col(FIXED.pct),
  };
  const chartX = MARGIN + tableW;
  const chartW = inner - tableW;

  // Date range: everything on the sheet, whole weeks, with a week of air either side.
  const dated = input.rows
    .map(r => r.task)
    .filter(t => t.startDate && t.finishDate && !input.isTbd(t));
  const days = [
    ...dated.flatMap(t => [t.startDate!, t.finishDate!]),
    ...(input.baseline
      ? input.rows.flatMap(r => {
          const b = input.baseline!.get(r.task.id);
          return b?.startDate && b.finishDate
            ? [b.startDate, b.finishDate]
            : [];
        })
      : []),
  ].sort();
  const lo = days[0] ?? input.today;
  const hi = days[days.length - 1] ?? addDays(input.today, 27);
  const first = addDays(input.weekStart(lo), -7);
  const last = addDays(input.weekStart(hi), 13);
  const span = diffDays(first, last) + 1;
  const dayWidth = chartW / span;

  // Headings: weeks under months while a week is wide enough to label; then months under years.
  const weekly = dayWidth * 7 >= 15;
  const bands = weekly
    ? {
        upper: ticks(first, last, dayWidth, monthStart, nextMonth, (d, w) =>
          w >= 44
            ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
            : w >= 18
              ? MONTHS[Number(d.slice(5, 7)) - 1]
              : ""
        ),
        lower: ticks(
          first,
          last,
          dayWidth,
          input.weekStart,
          d => addDays(d, 7),
          d => String(Number(d.slice(8, 10)))
        ),
      }
    : {
        upper: ticks(first, last, dayWidth, yearStart, nextYear, (d, w) =>
          w >= 22 ? d.slice(0, 4) : ""
        ),
        lower: ticks(first, last, dayWidth, monthStart, nextMonth, (d, w) =>
          w >= 16
            ? MONTHS[Number(d.slice(5, 7)) - 1]
            : w >= 7
              ? MONTHS[Number(d.slice(5, 7)) - 1][0]
              : ""
        ),
      };

  const weekends: { x: number; w: number }[] = [];
  if (dayWidth >= 2.5)
    for (let i = 0; i < span; i++) {
      const wd = parseDay(addDays(first, i)).getUTCDay();
      if (wd === 6)
        weekends.push({
          x: i * dayWidth,
          w: Math.min(2, span - i) * dayWidth,
        });
      else if (wd === 0 && i === 0) weekends.push({ x: 0, w: dayWidth });
    }

  const todayAt = diffDays(first, input.today);
  const todayX =
    todayAt >= 0 && todayAt < span ? (todayAt + 0.5) * dayWidth : null;

  const top = MARGIN + TITLE_H + HEAD_H;
  const rowsPerPage = Math.max(
    1,
    Math.floor((paper.h - top - MARGIN - FOOT_H) / ROW_H)
  );

  type Placed = { row: PdfRow; page: number; index: number; task: GanttTask };
  const placed = new Map<number, Placed>();
  const pages: PdfPage[] = [];
  input.rows.forEach((source, i) => {
    const page = Math.floor(i / rowsPerPage);
    const index = i % rowsPerPage;
    const task = source.task;
    const tbd = input.isTbd(task);
    const milestone = task.kind === "milestone";
    let bar: PdfBar | null = null;
    if (task.startDate && task.finishDate && !tbd) {
      const g = barGeometry(
        task.startDate,
        task.finishDate,
        first,
        dayWidth,
        false
      );
      const pct = Math.max(0, Math.min(100, Number(task.percentComplete) || 0));
      bar = milestone
        ? {
            kind: "milestone",
            x: diffDays(first, task.startDate) * dayWidth + dayWidth / 2,
            w: 0,
            pct,
            tone: input.isLate(task) ? "late" : "normal",
            critical: input.critical && !!task.isCritical,
          }
        : {
            kind: source.summary ? "summary" : "bar",
            x: g.x,
            // barGeometry's 8 px floor is for a pointer; on paper 1.5 pt is enough to see.
            w: Math.max(
              1.5,
              (diffDays(task.startDate, task.finishDate) + 1) * dayWidth
            ),
            pct,
            tone: input.isLate(task)
              ? "late"
              : task.kind === "sequence"
                ? "sequence"
                : "normal",
            critical: input.critical && !!task.isCritical,
          };
    }
    const b = input.baseline?.get(task.id);
    const row: PdfRow = {
      taskId: task.id,
      y: top + index * ROW_H,
      depth: source.depth,
      summary: source.summary,
      wbs: task.wbs ?? "",
      name: task.name,
      days: tbd || milestone ? "" : num(Number(task.durationDays) || 0),
      start: tbd ? "TBD" : task.startDate ? input.fmtDate(task.startDate) : "",
      finish: tbd
        ? "TBD"
        : task.finishDate
          ? input.fmtDate(task.finishDate)
          : "",
      pct: `${Math.round(Number(task.percentComplete) || 0)}%`,
      bar,
      baseline:
        b?.startDate && b.finishDate && !milestone
          ? {
              x: diffDays(first, b.startDate) * dayWidth,
              w: Math.max(
                1.5,
                (diffDays(b.startDate, b.finishDate) + 1) * dayWidth
              ),
            }
          : null,
    };
    (pages[page] ??= { rows: [], links: [] }).rows.push(row);
    placed.set(task.id, { row, page, index, task });
  });
  if (!pages.length) pages.push({ rows: [], links: [] });

  // A link is drawn when both ends are on the same page; one that crosses a page break is left out
  // rather than drawn to nowhere. The table still shows both tasks' dates.
  if (input.links)
    for (const dep of input.dependencies) {
      const from = placed.get(dep.predecessorId);
      const to = placed.get(dep.successorId);
      if (!from || !to || from.page !== to.page) continue;
      if (!from.row.bar || !to.row.bar) continue;
      const geometry = (p: Placed) => {
        const bar = p.row.bar!;
        return bar.kind === "milestone"
          ? { x: bar.x - 4, width: 8, startX: bar.x - 4, finishX: bar.x + 4 }
          : { x: bar.x, width: bar.w, startX: bar.x, finishX: bar.x + bar.w };
      };
      const fromY = from.index * ROW_H + ROW_H / 2;
      const toY = to.index * ROW_H + ROW_H / 2;
      const target = geometry(to);
      const path = linkPath(dep.type, geometry(from), fromY, target, toY);
      const atFinish = dep.type[1] === "F";
      pages[from.page].links.push({
        path,
        tipX: atFinish ? target.finishX : target.startX,
        tipY: toY,
        pointsLeft: atFinish,
        driving:
          input.critical && !!from.task.isCritical && !!to.task.isCritical,
      });
    }

  return {
    paper: { w: paper.w, h: paper.h },
    columns,
    chart: { x: chartX, w: chartW, top, first, last },
    dayWidth,
    bands,
    weekends,
    todayX,
    rowsPerPage,
    pages,
  };
}

/**
 * The PDF's built-in fonts cover Western European text only. Anything else would stop the export,
 * so common typographic characters are kept or swapped for their plain form and the rest become "?".
 */
const KEEP = "–—‘’“”•…€™";
const SWAP: Record<string, string> = {
  "→": "->",
  "←": "<-",
  "≤": "<=",
  "≥": ">=",
  "′": "'",
  "″": '"',
  " ": " ",
  "‑": "-",
  "−": "-",
  "\t": " ",
};
export function printable(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    const code = ch.codePointAt(0)!;
    if (SWAP[ch] !== undefined) out += SWAP[ch];
    else if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa1 && code <= 0xff) ||
      KEEP.includes(ch)
    )
      out += ch;
    else if (code < 0x20) out += " ";
    else out += "?";
  }
  return out;
}

/** `text` cut to fit `width`, ending in "…" when it had to be cut. */
export function fit(
  text: string,
  width: number,
  measure: (text: string) => number
): string {
  if (width <= 0) return "";
  if (measure(text) <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid).trimEnd() + "…") <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo ? text.slice(0, lo).trimEnd() + "…" : "";
}

export const CELL_PAD = PAD;
