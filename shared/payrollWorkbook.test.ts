import { describe, expect, it } from "vitest";
import { buildRoster } from "./crewRoster";
import { buildPayrollWorkbook } from "./payrollWorkbook";

const days = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06",
];
const workers = [
  { id: 1, name: "Elliot Begay", role: "Foreman", active: true },
  {
    id: 2,
    name: "Daniel Bautista",
    role: "Journeyman Ironworker",
    active: true,
  },
  { id: 3, name: "No Hours", role: null, active: true },
];
const entries = [
  {
    userId: 1,
    projectId: 10,
    timeCodeId: 1,
    entryDate: "2026-11-30",
    hours: 8,
  },
  {
    userId: 1,
    projectId: 10,
    timeCodeId: 2,
    entryDate: "2026-11-30",
    hours: 2,
  },
  {
    userId: 1,
    projectId: 11,
    timeCodeId: 1,
    entryDate: "2026-12-01",
    hours: 8,
  },
  {
    userId: 2,
    projectId: 10,
    timeCodeId: 1,
    entryDate: "2026-11-30",
    hours: 7.5,
  },
];
const codes = [
  { id: 1, name: "Regular", multiplier: 1 },
  { id: 2, name: "Overtime", multiplier: 1.5 },
  { id: 3, name: "Standby / Delay", multiplier: 1 },
  { id: 4, name: "Double Time", multiplier: 2 },
  { id: 5, name: "Travel", multiplier: 1 },
];
const roster = buildRoster({
  days,
  workers,
  entries,
  elsewhere: [],
  overtimeId: 2,
});
const book = buildPayrollWorkbook({
  company: "FM Steel",
  days,
  rows: roster.rows,
  entries,
  jobs: [
    { id: 10, code: "26-006", name: "CAMI" },
    { id: 11, code: "25-014", name: "Madison" },
  ],
  codes,
  regularId: 1,
  overtimeId: 2,
  preparedBy: "Nick",
  preparedOn: "2026-12-02",
});

describe("payroll workbook", () => {
  it("summarises each person with hours, by day, regular and overtime", () => {
    const [summary] = book;
    expect(summary.rows.map(r => r[0])).toEqual([
      "Daniel Bautista",
      "Elliot Begay",
    ]);
    const elliot = summary.rows[1];
    expect(elliot.slice(2, 4)).toEqual([10, 8]);
    expect(summary.header.slice(-4)).toEqual([
      "Regular",
      "Overtime (1.5x)",
      "Other jobs",
      "Week total",
    ]);
    expect(elliot.slice(-4)).toEqual([16, 2, 0, 18]);
    expect(summary.total?.at(-1)).toBe(25.5);
  });

  it("splits hours by job and keeps a traceable detail line for each entry", () => {
    const [, byJob, detail] = book;
    expect(byJob.rows).toContainEqual([
      "Elliot Begay",
      "Foreman",
      "26-006",
      "CAMI",
      8,
      2,
      10,
    ]);
    expect(byJob.rows).toContainEqual([
      "Elliot Begay",
      "Foreman",
      "25-014",
      "Madison",
      8,
      0,
      8,
    ]);
    expect(detail.rows).toHaveLength(4);
    expect(detail.rows).toContainEqual([
      "2026-11-30",
      "Elliot Begay",
      "Foreman",
      "26-006",
      "CAMI",
      "Overtime (1.5x)",
      2,
    ]);
  });

  it("makes the three sheets agree on the total", () => {
    const totals = book.map(s => s.total?.at(-1));
    expect(new Set(totals).size).toBe(1);
  });

  it("gives standby, travel, double time and every other code its own column", () => {
    const mixed = [
      ...entries,
      {
        userId: 2,
        projectId: 10,
        timeCodeId: 3,
        entryDate: "2026-12-01",
        hours: 3,
      },
      {
        userId: 2,
        projectId: 10,
        timeCodeId: 4,
        entryDate: "2026-12-05",
        hours: 4,
      },
      {
        userId: 2,
        projectId: 11,
        timeCodeId: 5,
        entryDate: "2026-12-02",
        hours: 1.5,
      },
      // An entry with no code is straight time.
      {
        userId: 2,
        projectId: 11,
        timeCodeId: null,
        entryDate: "2026-12-02",
        hours: 2,
      },
    ];
    const rows = buildRoster({
      days,
      workers,
      entries: mixed,
      elsewhere: [],
      overtimeId: 2,
    }).rows;
    const [summary, byJob, detail] = buildPayrollWorkbook({
      company: "FM Steel",
      days,
      rows,
      entries: mixed,
      jobs: [
        { id: 10, code: "26-006", name: "CAMI" },
        { id: 11, code: "25-014", name: "Madison" },
      ],
      codes,
      regularId: 1,
      overtimeId: 2,
      preparedBy: "Nick",
      preparedOn: "2026-12-02",
    });
    // Regular first, overtime next, then the rest by name, premium codes marked with their multiplier.
    expect(summary.header.slice(9)).toEqual([
      "Regular",
      "Overtime (1.5x)",
      "Double Time (2x)",
      "Standby / Delay",
      "Travel",
      "Other jobs",
      "Week total",
    ]);
    const daniel = summary.rows.find(r => r[0] === "Daniel Bautista")!;
    expect(daniel.slice(9)).toEqual([9.5, 0, 4, 3, 1.5, 0, 18]);
    // Nothing premium is counted as straight time on any sheet.
    expect(byJob.rows).toContainEqual([
      "Daniel Bautista",
      "Journeyman Ironworker",
      "26-006",
      "CAMI",
      7.5,
      0,
      4,
      3,
      0,
      14.5,
    ]);
    expect(detail.rows).toContainEqual([
      "2026-12-05",
      "Daniel Bautista",
      "Journeyman Ironworker",
      "26-006",
      "CAMI",
      "Double Time (2x)",
      4,
    ]);
    // Code columns and the week total still add up to the same hours.
    const codeColumns = daniel.slice(9, 14) as number[];
    expect(codeColumns.reduce((n, h) => n + h, 0)).toBe(daniel.at(-1));
    const totals = [summary, byJob, detail].map(s => s.total?.at(-1));
    expect(new Set(totals).size).toBe(1);
  });

  it("never pays hours on a removed code as straight time", () => {
    const withGone = [
      ...entries,
      {
        userId: 2,
        projectId: 10,
        timeCodeId: 99,
        entryDate: "2026-12-03",
        hours: 2,
      },
    ];
    const rows = buildRoster({
      days,
      workers,
      entries: withGone,
      elsewhere: [],
      overtimeId: 2,
    }).rows;
    const [summary] = buildPayrollWorkbook({
      company: "FM Steel",
      days,
      rows,
      entries: withGone,
      jobs: [{ id: 10, code: "26-006", name: "CAMI" }],
      codes,
      regularId: 1,
      overtimeId: 2,
      preparedBy: "Nick",
      preparedOn: "2026-12-02",
    });
    expect(summary.header.at(-3)).toBe("Unknown code (check rate)");
    const plain = buildPayrollWorkbook({
      company: "FM Steel",
      days,
      rows: buildRoster({
        days,
        workers,
        entries,
        elsewhere: [],
        overtimeId: 2,
      }).rows,
      entries,
      jobs: [{ id: 10, code: "26-006", name: "CAMI" }],
      codes,
      regularId: 1,
      overtimeId: 2,
      preparedBy: "Nick",
      preparedOn: "2026-12-02",
    })[0];
    // The two hours sit in their own column, not added to anyone's Regular.
    const regularAt = summary.header.indexOf("Regular");
    expect(summary.rows.map(r => r[regularAt])).toEqual(
      plain.rows.map(r => r[plain.header.indexOf("Regular")])
    );
  });
});
