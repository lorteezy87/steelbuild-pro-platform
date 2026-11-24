import { describe, expect, it } from "vitest";
import { WorkCalendar } from "../../engine/calendar";
import { deriveWeeklyTons, type TonsSequence } from "./weeklyTons";
import { REPORT_TEMPLATES } from "../../../shared/reportTemplates";
import { REPORT_SOURCES } from "../../../shared/reports";
import { aggregateReport } from "./aggregation";
import {
  buildExportCsv,
  buildExportSheet,
} from "../../../client/src/features/reports/exportSheet";
const cal = new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 });
const calendars = new Map([[1, cal]]);
const seq = (extra: Partial<TonsSequence> = {}): TonsSequence => ({
  projectId: 1,
  kind: "sequence",
  isSummary: false,
  startDate: "2026-11-02",
  finishDate: "2026-11-13",
  plannedTons: 100,
  ...extra,
});

describe("weekly tons derivation", () => {
  it("phases planned tons across working weeks and credits delayed actuals to report week", () => {
    const result = deriveWeeklyTons(
      [seq()],
      [
        {
          projectId: 1,
          reportDate: "2026-11-17",
          tons: 30,
          status: "approved",
        },
      ],
      calendars,
      "2026-11-20"
    );
    expect(result).toEqual([
      {
        projectId: 1,
        week: "2026-11-02",
        plannedTons: 50,
        actualTons: 0,
        cumulativePlanned: 50,
        cumulativeActual: 0,
      },
      {
        projectId: 1,
        week: "2026-11-09",
        plannedTons: 50,
        actualTons: 0,
        cumulativePlanned: 100,
        cumulativeActual: 0,
      },
      {
        projectId: 1,
        week: "2026-11-16",
        plannedTons: 0,
        actualTons: 30,
        cumulativePlanned: 100,
        cumulativeActual: 30,
      },
    ]);
  });
  it("uses job calendar holidays and weekends, conserving total planned tons", () => {
    const holiday = new WorkCalendar({
      workDays: [1, 2, 3, 4, 5],
      hoursPerDay: 8,
      exceptions: [{ date: "2026-11-06", isWorking: false }],
    });
    const result = deriveWeeklyTons(
      [seq({ plannedTons: 90 })],
      [],
      new Map([[1, holiday]]),
      "2026-11-20"
    );
    expect(result.map(r => r.plannedTons)).toEqual([40, 50]);
    expect(result.at(-1)?.cumulativePlanned).toBe(90);
  });
  it("ignores draft/submitted/rejected progress and invalid dates, summaries and nonsequences", () => {
    const result = deriveWeeklyTons(
      [
        seq(),
        seq({ isSummary: true }),
        seq({ kind: "task" }),
        seq({ finishDate: "2026-11-01" }),
        seq({ startDate: "2026-02-30" }),
      ],
      [
        ...["draft", "submitted", "rejected"].map(status => ({
          projectId: 1,
          reportDate: "2026-11-03",
          tons: 999,
          status,
        })),
        {
          projectId: 1,
          reportDate: "2026-02-30",
          tons: 999,
          status: "approved",
        },
        { projectId: 1, reportDate: "invalid", tons: 999, status: "approved" },
        {
          projectId: 1,
          reportDate: "2026-11-10",
          tons: 12,
          status: "approved",
        },
        {
          projectId: 2,
          reportDate: "2026-11-10",
          tons: 999,
          status: "approved",
        },
      ],
      calendars,
      "2026-11-20"
    );
    expect(result.map(r => r.actualTons)).toEqual([0, 12]);
    expect(result.at(-1)?.cumulativePlanned).toBe(100);
  });
  it("fills missing weeks, separates jobs and leaves future actuals unavailable", () => {
    const result = deriveWeeklyTons(
      [
        seq({ finishDate: "2026-11-06", plannedTons: 50 }),
        seq({ projectId: 2, plannedTons: 200 }),
      ],
      [
        {
          projectId: 1,
          reportDate: "2026-11-24",
          tons: 10,
          status: "approved",
        },
      ],
      new Map([
        [1, cal],
        [2, cal],
      ]),
      "2026-11-09"
    );
    expect(
      result
        .filter(r => r.projectId === 1)
        .map(r => [r.week, r.plannedTons, r.actualTons, r.cumulativeActual])
    ).toEqual([
      ["2026-11-02", 50, 0, 0],
      ["2026-11-09", 0, 0, 0],
      ["2026-11-16", 0, null, null],
      ["2026-11-23", 0, null, null],
    ]);
    expect(
      result.filter(r => r.projectId === 2).at(-1)?.cumulativePlanned
    ).toBe(200);
    expect(deriveWeeklyTons([], [], calendars, "2026-11-09")).toEqual([]);
  });
  it("the versioned template renders and exports independent weekly plan and actual lines", () => {
    const template = REPORT_TEMPLATES.find(t => t.key === "tons-by-week-plan")!;
    expect(template.version).toBe(2);
    expect(template.config.source).toBe("weeklyTons");
    expect(template.description).toContain(
      "approved daily progress by report date"
    );
    const weeks = deriveWeeklyTons(
      [seq()],
      [
        {
          projectId: 1,
          reportDate: "2026-11-17",
          tons: 30,
          status: "approved",
        },
      ],
      calendars,
      "2026-11-20"
    );
    const rows = weeks.flatMap(w => [
      { week: w.week, measure: "planned", tons: w.plannedTons },
      { week: w.week, measure: "actual", tons: w.actualTons },
    ]);
    const result = aggregateReport(
      rows,
      template.config,
      REPORT_SOURCES.weeklyTons.columns,
      "2026-11-20"
    );
    expect(result.stacked?.keys.map(k => k.label)).toEqual([
      "Actual tons",
      "Planned tons",
    ]);
    expect(result.stacked?.rows.map(r => [r.label, r.s0, r.s1])).toEqual([
      ["2026-11-02", 0, 50],
      ["2026-11-09", 0, 50],
      ["2026-11-16", 30, 0],
    ]);
    expect(
      buildExportSheet(result, "Weekly").columns.map(c => c.label)
    ).toEqual(["Week", "Actual tons", "Planned tons"]);
    expect(buildExportCsv(result)).toContain('"2026-11-16","30","0"');
  });
});
