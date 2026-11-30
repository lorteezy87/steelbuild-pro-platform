import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/format";
import type { Dependency, GanttTask, TaskRow } from "./model";
import { buildSchedulePdf, type SchedulePdfOptions } from "./pdfExport";
import {
  fit,
  layoutSchedulePdf,
  printable,
  ROW_H,
  type SchedulePdfInput,
} from "./pdfLayout";

const TODAY = "2026-11-30";
let nextId = 1;
function task(extra: Partial<GanttTask> & { name: string }): GanttTask {
  return {
    id: nextId++,
    parentId: null,
    wbs: "",
    kind: "task",
    startDate: "2026-11-02",
    finishDate: "2026-11-06",
    durationDays: 5,
    percentComplete: 0,
    isCritical: false,
    scheduleHealth: "on_track",
    ...extra,
  } as GanttTask;
}
const row = (t: GanttTask, depth = 0, summary = false): TaskRow => ({
  task: t,
  depth,
  summary,
});

/** A small job: two summaries, sequences under them, a milestone, a late task, a TBD task. */
function job(sequences = 6) {
  nextId = 1;
  const rows: TaskRow[] = [];
  const dependencies: Dependency[] = [];
  const preconstruction = task({
    name: "Preconstruction",
    wbs: "1",
    startDate: "2026-10-05",
    finishDate: "2026-10-30",
    durationDays: 20,
    percentComplete: 100,
  });
  rows.push(row(preconstruction, 0, true));
  const submittals = task({
    name: "Submittals and approvals",
    wbs: "1.1",
    parentId: preconstruction.id,
    startDate: "2026-10-05",
    finishDate: "2026-10-23",
    durationDays: 15,
    percentComplete: 100,
  });
  const mobilize = task({
    name: "Mobilize crane and crew",
    wbs: "1.2",
    parentId: preconstruction.id,
    kind: "milestone",
    startDate: "2026-10-30",
    finishDate: "2026-10-30",
    durationDays: 0,
    percentComplete: 100,
  });
  rows.push(row(submittals, 1), row(mobilize, 1));
  dependencies.push({
    id: 1,
    predecessorId: submittals.id,
    successorId: mobilize.id,
    type: "FS",
    lagDays: 0,
  } as Dependency);
  const erection = task({
    name: "Steel erection",
    wbs: "2",
    startDate: "2026-11-02",
    finishDate: addDays("2026-11-02", sequences * 7 + 4),
    durationDays: sequences * 5,
    percentComplete: 30,
  });
  rows.push(row(erection, 0, true));
  let previous = mobilize;
  for (let i = 0; i < sequences; i++) {
    const start = addDays("2026-11-02", i * 7);
    const sequence = task({
      name: `Sequence ${i + 1}: columns, beams and deck at grid ${String.fromCharCode(65 + (i % 6))}`,
      wbs: `2.${i + 1}`,
      parentId: erection.id,
      kind: "sequence",
      startDate: start,
      finishDate: addDays(start, 4),
      percentComplete: i === 0 ? 100 : i === 1 ? 60 : 0,
      isCritical: i < 3,
      scheduleHealth: i === 1 ? "delayed" : "on_track",
    });
    rows.push(row(sequence, 1));
    dependencies.push({
      id: dependencies.length + 1,
      predecessorId: previous.id,
      successorId: sequence.id,
      type: "FS",
      lagDays: 0,
    } as Dependency);
    previous = sequence;
  }
  const tbd = task({
    name: "Punch list (date to be set)",
    wbs: "3",
    startDate: null,
    finishDate: null,
    durationDays: 0,
  });
  rows.push(row(tbd));
  return { rows, dependencies, tbdId: tbd.id, erectionId: erection.id };
}

const input = (
  extra: Partial<SchedulePdfInput> & Pick<SchedulePdfInput, "rows">
): SchedulePdfInput => ({
  dependencies: [],
  baseline: null,
  today: TODAY,
  critical: false,
  links: true,
  paper: "tabloid",
  isLate: t => t.scheduleHealth === "delayed",
  isTbd: t => !t.startDate,
  fmtDate: day => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(2, 4)}`,
  // Weeks start on Sunday.
  weekStart: day => addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay()),
  ...extra,
});

describe("printed schedule layout", () => {
  it("fits the whole date range across the chart, in whole weeks with a week of air", () => {
    const { rows } = job();
    const layout = layoutSchedulePdf(input({ rows }));
    // Earliest task is Mon Oct 5; its week starts Sun Oct 4; one more week back.
    expect(layout.chart.first).toBe("2026-09-27");
    expect(new Date(`${layout.chart.first}T00:00:00Z`).getUTCDay()).toBe(0);
    const days =
      (Date.parse(layout.chart.last) - Date.parse(layout.chart.first)) / 864e5 +
      1;
    expect(days % 7).toBe(0);
    expect(layout.dayWidth * days).toBeCloseTo(layout.chart.w, 6);
    expect(layout.chart.x + layout.chart.w).toBeCloseTo(layout.paper.w - 28, 6);
    for (const page of layout.pages)
      for (const r of page.rows)
        if (r.bar) {
          expect(r.bar.x).toBeGreaterThanOrEqual(0);
          expect(r.bar.x + r.bar.w).toBeLessThanOrEqual(layout.chart.w + 0.001);
        }
  });

  it("places a bar by its dates and keeps the task's own figures in the table", () => {
    const { rows } = job();
    const layout = layoutSchedulePdf(input({ rows }));
    const second = layout.pages[0].rows.find(r => r.wbs === "2.2")!;
    const daysIn =
      (Date.parse("2026-11-09") - Date.parse(layout.chart.first)) / 864e5;
    expect(second.bar).toMatchObject({ kind: "bar", pct: 60, tone: "late" });
    expect(second.bar!.x).toBeCloseTo(daysIn * layout.dayWidth, 6);
    expect(second.bar!.w).toBeCloseTo(5 * layout.dayWidth, 6);
    expect(second).toMatchObject({
      days: "5",
      start: "11/09/26",
      finish: "11/13/26",
      pct: "60%",
      depth: 1,
    });
  });

  it("draws summaries, milestones, sequences and undated tasks each their own way", () => {
    const { rows, tbdId } = job();
    const all = layoutSchedulePdf(input({ rows })).pages.flatMap(p => p.rows);
    expect(all.find(r => r.wbs === "2")!.bar!.kind).toBe("summary");
    expect(all.find(r => r.wbs === "1.2")!.bar).toMatchObject({
      kind: "milestone",
      w: 0,
    });
    expect(all.find(r => r.wbs === "1.2")!.days).toBe("");
    expect(all.find(r => r.wbs === "2.4")!.bar!.tone).toBe("sequence");
    const undated = all.find(r => r.taskId === tbdId)!;
    expect(undated.bar).toBeNull();
    expect(undated).toMatchObject({ start: "TBD", finish: "TBD" });
  });

  it("continues on more pages, the same number of rows on each, in order", () => {
    const { rows } = job(70);
    const layout = layoutSchedulePdf(input({ rows, paper: "letter" }));
    expect(layout.rowsPerPage).toBe(30);
    expect(layout.pages.map(p => p.rows.length)).toEqual([30, 30, 15]);
    expect(layout.pages.flatMap(p => p.rows).map(r => r.taskId)).toEqual(
      rows.map(r => r.task.id)
    );
    for (const page of layout.pages) {
      expect(page.rows[0].y).toBe(layout.chart.top);
      const last = page.rows[page.rows.length - 1];
      expect(last.y + ROW_H).toBeLessThanOrEqual(layout.paper.h - 28 - 24);
    }
    expect(layoutSchedulePdf(input({ rows })).rowsPerPage).toBe(42);
  });

  it("draws a link only when both ends are on the same page", () => {
    const { rows, dependencies } = job(70);
    const layout = layoutSchedulePdf(
      input({ rows, dependencies, paper: "letter" })
    );
    const drawn = layout.pages.reduce((n, p) => n + p.links.length, 0);
    // 71 links; the two that cross a page break are left out.
    expect(dependencies).toHaveLength(71);
    expect(drawn).toBe(69);
    const off = layoutSchedulePdf(input({ rows, dependencies, links: false }));
    expect(off.pages.every(p => p.links.length === 0)).toBe(true);
  });

  it("ends a finish-to-start link at the start of the successor, pointing right", () => {
    const { rows, dependencies } = job();
    const layout = layoutSchedulePdf(input({ rows, dependencies }));
    const third = layout.pages[0].rows.find(r => r.wbs === "2.3")!;
    const link = layout.pages[0].links.find(
      l =>
        Math.abs(l.tipX - third.bar!.x) < 0.001 &&
        l.tipY === third.y - layout.chart.top + ROW_H / 2
    );
    expect(link).toMatchObject({ pointsLeft: false, driving: false });
    expect(link!.path.startsWith("M ")).toBe(true);
  });

  it("marks critical tasks and driving links only when Critical is on", () => {
    const { rows, dependencies } = job();
    const plain = layoutSchedulePdf(input({ rows, dependencies }));
    expect(plain.pages[0].rows.some(r => r.bar?.critical)).toBe(false);
    const marked = layoutSchedulePdf(
      input({ rows, dependencies, critical: true })
    );
    expect(
      marked.pages[0].rows.filter(r => r.bar?.critical).map(r => r.wbs)
    ).toEqual(["2.1", "2.2", "2.3"]);
    expect(marked.pages[0].links.filter(l => l.driving)).toHaveLength(2);
  });

  it("shows the baseline only when asked, and widens the range to hold it", () => {
    const { rows } = job();
    const first = rows.find(r => r.task.wbs === "1.1")!.task;
    const baseline = new Map([
      [first.id, { startDate: "2026-09-14", finishDate: "2026-10-02" }],
    ]);
    const without = layoutSchedulePdf(input({ rows }));
    expect(without.pages[0].rows.every(r => r.baseline === null)).toBe(true);
    const withIt = layoutSchedulePdf(input({ rows, baseline }));
    expect(withIt.chart.first).toBe("2026-09-06");
    const b = withIt.pages[0].rows.find(r => r.wbs === "1.1")!.baseline!;
    expect(b.w).toBeCloseTo(19 * withIt.dayWidth, 6);
  });

  it("labels weeks under months on a short job and months under years on a long one", () => {
    const short = layoutSchedulePdf(input({ rows: job().rows }));
    expect(short.bands.upper.map(t => t.label).filter(Boolean)).toEqual([
      "Sep",
      "Oct 2026",
      "Nov 2026",
      "Dec 2026",
    ]);
    expect(short.bands.lower[0].label).toBe("27");
    expect(short.weekends.length).toBeGreaterThan(0);
    const long = job();
    long.rows.push(
      row(
        task({
          name: "Closeout",
          startDate: "2029-03-01",
          finishDate: "2029-03-05",
        })
      )
    );
    const wide = layoutSchedulePdf(input({ rows: long.rows, paper: "letter" }));
    expect(wide.bands.upper.map(t => t.label)).toEqual([
      "2026",
      "2027",
      "2028",
      "2029",
    ]);
    expect(
      wide.bands.lower.some(t => t.label === "J" || t.label === "Jan")
    ).toBe(true);
    expect(wide.weekends).toEqual([]);
  });

  it("puts today's line inside the range and leaves it out when today is outside", () => {
    const { rows } = job();
    const layout = layoutSchedulePdf(input({ rows }));
    expect(layout.todayX).toBeGreaterThan(0);
    expect(layout.todayX).toBeLessThan(layout.chart.w);
    expect(
      layoutSchedulePdf(input({ rows, today: "2028-01-01" })).todayX
    ).toBeNull();
  });

  it("still makes one page for a schedule with nothing on it", () => {
    const layout = layoutSchedulePdf(input({ rows: [] }));
    expect(layout.pages).toHaveLength(1);
    expect(layout.chart.first <= TODAY && TODAY <= layout.chart.last).toBe(
      true
    );
  });
});

describe("text on the printed schedule", () => {
  it("keeps Western European text and swaps what the built-in fonts cannot draw", () => {
    expect(printable("Señor Müller – Niveau 2 • 6'-0\"")).toBe(
      "Señor Müller – Niveau 2 • 6'-0\""
    );
    expect(printable("A → B ≤ 5′ 6″\tend")).toBe("A -> B <= 5' 6\" end");
    expect(printable("鉄骨 erection ✅")).toBe("?? erection ?");
    expect(printable("line\nbreak")).toBe("line break");
  });

  it("cuts long text to the width with an ellipsis, and leaves short text alone", () => {
    const measure = (t: string) => t.length * 5;
    expect(fit("Sequence 1", 100, measure)).toBe("Sequence 1");
    expect(fit("Sequence 12: columns and beams", 60, measure)).toBe(
      "Sequence 12…"
    );
    expect(fit("Sequence", 4, measure)).toBe("");
    expect(fit("Sequence", 0, measure)).toBe("");
  });
});

describe("schedule PDF file", () => {
  const options = (
    extra: Partial<SchedulePdfOptions> = {}
  ): SchedulePdfOptions => {
    const { rows, dependencies } = job(extra.rows ? 0 : 60);
    return {
      ...input({ rows, dependencies, critical: true }),
      job: "25-101 Riverside Medical Office – Bldg B",
      showing: "",
      printedAt: "Nov 30, 2026 7:55 AM",
      ...extra,
    };
  };

  it("is a real PDF with one page per sheet at the chosen paper size", async () => {
    const lib = await import("pdf-lib");
    for (const [paper, size, pages] of [
      ["tabloid", [1224, 792], 2],
      ["letter", [792, 612], 3],
    ] as const) {
      const bytes = await buildSchedulePdf(options({ paper }));
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
      const doc = await lib.PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(pages);
      expect([doc.getPage(0).getWidth(), doc.getPage(0).getHeight()]).toEqual(
        size
      );
      expect(doc.getTitle()).toBe(
        "25-101 Riverside Medical Office – Bldg B schedule"
      );
      if (process.env.SCHEDULE_PDF_OUT)
        writeFileSync(`${process.env.SCHEDULE_PDF_OUT}-${paper}.pdf`, bytes);
    }
  });

  it("does not fail on names the built-in fonts cannot draw", async () => {
    const odd = task({ name: "鉄骨建方 → Level 3 ✅ (η=0.9)", wbs: "9" });
    const bytes = await buildSchedulePdf(
      options({
        rows: [row(odd)],
        job: "Ünïcode Jöb 🚧",
        showing: 'Search "鉄骨"',
      })
    );
    expect(bytes.length).toBeGreaterThan(800);
  });
});
