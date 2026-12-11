import { describe, expect, it } from "vitest";
import { type ExportTask, type MsProjectExportInput } from "./msProjectExport";
import { buildP6Xer, xerBytes } from "./p6XerExport";

const task = (
  id: number,
  name: string,
  extra: Partial<ExportTask> = {}
): ExportTask => ({
  id,
  parentId: null,
  sortOrder: id,
  wbs: null,
  name,
  kind: "task",
  isSummary: false,
  schedulingMode: "auto",
  constraintType: "asap",
  constraintDate: null,
  startDate: null,
  finishDate: null,
  durationDays: 1,
  percentComplete: 0,
  actualStart: null,
  actualFinish: null,
  ...extra,
});
const input: MsProjectExportInput = {
  title: "2417 Harbor & Main Parking",
  today: "2026-12-08",
  calendar: {
    hoursPerDay: 8,
    workDays: [1, 2, 3, 4, 5],
    holidays: [{ date: "2026-12-25", name: "Christmas" }],
    workingDates: ["2026-12-19"],
  },
  tasks: [
    task(10, "Level 2 erection", {
      isSummary: true,
      wbs: "1",
      startDate: "2026-12-14",
      finishDate: "2026-12-23",
      durationDays: 8,
    }),
    task(11, "Seq 1 columns", {
      parentId: 10,
      sortOrder: 1,
      wbs: "1.1",
      startDate: "2026-12-14",
      finishDate: "2026-12-17",
      durationDays: 4,
      percentComplete: 50,
      actualStart: "2026-12-14",
      isCritical: true,
    }),
    task(12, "Seq 1 beams <W24>", {
      parentId: 10,
      sortOrder: 2,
      wbs: "1.2",
      startDate: "2026-12-16",
      finishDate: "2026-12-23",
      durationDays: 5,
      description: "Moment frames on grid C",
    }),
    task(13, "Deck released", {
      kind: "milestone",
      sortOrder: 20,
      startDate: "2026-12-23",
      finishDate: "2026-12-23",
      durationDays: 0,
      constraintType: "fnlt",
      constraintDate: "2026-12-24",
    }),
    task(14, "Stair 2 delivery", {
      sortOrder: 30,
      startDate: "2027-01-04",
      finishDate: "2027-01-05",
      durationDays: 2,
      driver: "gate:7",
    }),
    task(15, "Punch list", { sortOrder: 40, datesTbd: true, durationDays: 3 }),
    task(16, "Embed survey", {
      sortOrder: 50,
      schedulingMode: "manual",
      startDate: "2026-12-10",
      finishDate: "2026-12-11",
      durationDays: 2,
    }),
  ],
  dependencies: [
    { predecessorId: 11, successorId: 12, type: "SS", lagDays: 2 },
    { predecessorId: 12, successorId: 13, type: "FS", lagDays: 0 },
    { predecessorId: 13, successorId: 14, type: "FS", lagDays: -1 },
    { predecessorId: 999, successorId: 16, type: "FS", lagDays: 0 },
  ],
  assignments: [
    { taskId: 11, resource: "Raising gang A", allocationPct: 100 },
    { taskId: 12, resource: "Raising gang A", allocationPct: 150 },
    { taskId: 12, resource: "Crane 90T", allocationPct: 100 },
    { taskId: 10, resource: "Raising gang A", allocationPct: 100 },
  ],
  baseline: [{ taskId: 11, startDate: "2026-12-14", finishDate: "2026-12-16" }],
};

/** XER tables as rows keyed by field name. */
function readXer(xer: string) {
  const tables: Record<string, Record<string, string>[]> = {};
  let name = "",
    fields: string[] = [];
  for (const line of xer.split("\r\n")) {
    const [kind, ...cells] = line.split("\t");
    if (kind === "%T") tables[(name = cells[0])] = [];
    else if (kind === "%F") fields = cells;
    else if (kind === "%R") {
      expect(cells).toHaveLength(fields.length);
      tables[name].push(
        Object.fromEntries(fields.map((f, i) => [f, cells[i]]))
      );
    }
  }
  return tables;
}

describe("Primavera P6 export", () => {
  const xer = buildP6Xer({
    ...input,
    projectId: "2417",
    tasks: input.tasks.map(t => (t.id === 13 ? { ...t, totalFloat: 2.5 } : t)),
  });
  const x = readXer(xer);
  const byName = (name: string) => x.TASK.find(t => t.task_name === name)!;

  it("writes the P6 header, tables and end marker", () => {
    const lines = xer.split("\r\n");
    expect(lines[0]).toMatch(/^ERMHDR\t19\.12\t2026-12-08\t/);
    expect(lines.at(-2)).toBe("%E");
    expect(Object.keys(x)).toEqual([
      "CURRTYPE",
      "MEMOTYPE",
      "PROJECT",
      "CALENDAR",
      "PROJWBS",
      "RSRC",
      "TASK",
      "TASKMEMO",
      "TASKPRED",
      "TASKRSRC",
    ]);
    expect(x.PROJECT[0]).toMatchObject({
      proj_short_name: "2417",
      plan_start_date: "2026-12-10 08:00",
      scd_end_date: "2027-01-05 17:00",
    });
  });

  it("turns summary rows into WBS and detail rows into activities", () => {
    expect(
      x.PROJWBS.map(w => [
        w.wbs_id,
        w.wbs_short_name,
        w.wbs_name,
        w.parent_wbs_id,
      ])
    ).toEqual([
      ["1", "2417", "2417 Harbor & Main Parking", ""],
      ["2", "1", "Level 2 erection", "1"],
    ]);
    expect(
      x.TASK.map(t => [t.task_code, t.task_name, t.wbs_id, t.task_type])
    ).toEqual([
      ["1.1", "Seq 1 columns", "2", "TT_Task"],
      ["1.2", "Seq 1 beams <W24>", "2", "TT_Task"],
      ["2", "Deck released", "1", "TT_FinMile"],
      ["3", "Stair 2 delivery", "1", "TT_Task"],
      ["4", "Punch list", "1", "TT_Task"],
      ["5", "Embed survey", "1", "TT_Task"],
    ]);
  });

  it("keeps dates, progress, float, constraints and notes", () => {
    expect(byName("Seq 1 columns")).toMatchObject({
      status_code: "TK_Active",
      phys_complete_pct: "50",
      act_start_date: "2026-12-14 08:00",
      early_start_date: "2026-12-14 08:00",
      early_end_date: "2026-12-17 17:00",
      target_drtn_hr_cnt: "32",
      remain_drtn_hr_cnt: "16",
      driving_path_flag: "Y",
    });
    expect(byName("Deck released")).toMatchObject({
      cstr_type: "CS_MEOB",
      cstr_date: "2026-12-24 17:00",
      total_float_hr_cnt: "20",
      early_end_date: "2026-12-23 17:00",
    });
    expect(byName("Stair 2 delivery")).toMatchObject({
      cstr_type: "CS_MSOA",
      cstr_date: "2027-01-04 08:00",
    });
    expect(byName("Punch list").early_start_date).toBe("");
    const memo = (name: string) =>
      x.TASKMEMO.find(m => m.task_id === byName(name).task_id)?.task_memo;
    expect(memo("Seq 1 beams <W24>")).toBe(
      "<html><body>Moment frames on grid C</body></html>"
    );
    expect(memo("Stair 2 delivery")).toMatch(/readiness gate/);
  });

  it("links activities with type and lag in hours, leaving out other jobs", () => {
    const code = (id: string) => x.TASK.find(t => t.task_id === id)!.task_code;
    expect(
      x.TASKPRED.map(p => [
        code(p.pred_task_id),
        code(p.task_id),
        p.pred_type,
        p.lag_hr_cnt,
      ])
    ).toEqual([
      ["1.1", "1.2", "PR_SS", "16"],
      ["1.2", "2", "PR_FS", "0"],
      ["2", "3", "PR_FS", "-8"],
    ]);
  });

  it("writes the job calendar with holidays and working days", () => {
    const data = x.CALENDAR[0].clndr_data;
    expect(data).toContain("(0||1()())"); // Sunday off
    expect(data).toContain(
      "(0||2()((0||0(f|12:00|s|08:00)())(0||1(f|17:00|s|13:00)())))"
    );
    expect(data).toContain("(d|46375)((0||0("); // 2026-12-19 worked
    expect(data).toContain("(d|46381)())"); // 2026-12-25 off
  });

  it("assigns crews to activities, not to WBS", () => {
    expect(x.RSRC.map(r => r.rsrc_name)).toEqual([
      "Raising gang A",
      "Crane 90T",
    ]);
    expect(
      x.TASKRSRC.map(a => [
        a.task_id,
        a.rsrc_id,
        a.target_qty_per_hr,
        a.target_qty,
      ])
    ).toEqual([
      [byName("Seq 1 columns").task_id, "1", "1", "32"],
      [byName("Seq 1 beams <W24>").task_id, "1", "1.5", "60"],
      [byName("Seq 1 beams <W24>").task_id, "2", "1", "40"],
    ]);
  });

  it("encodes as Windows-1252 and keeps fields on one line", () => {
    const bytes = xerBytes("Café – 12’\t✓");
    expect([...bytes]).toEqual([
      67, 97, 102, 0xe9, 32, 0x96, 32, 49, 50, 0x92, 9, 0x3f,
    ]);
    const odd = buildP6Xer({
      ...input,
      tasks: [
        task(1, "Line one\nline\ttwo", {
          startDate: "2026-12-14",
          finishDate: "2026-12-14",
        }),
      ],
      dependencies: [],
      assignments: [],
    });
    expect(readXer(odd).TASK[0].task_name).toBe("Line one line two");
  });
});
