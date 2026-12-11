import { describe, expect, it } from "vitest";
import { type ExportTask, type MsProjectExportInput } from "./msProjectExport";
import { buildP6Xer, p6Guid, xerBytes } from "./p6XerExport";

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
      "OBS",
      "PROJECT",
      "CALENDAR",
      "SCHEDOPTIONS",
      "PROJWBS",
      "RSRC",
      "TASK",
      "TASKMEMO",
      "TASKPRED",
      "TASKRSRC",
    ]);
    expect(x.PROJECT[0]).toMatchObject({
      proj_short_name: "2417",
      plan_start_date: "2026-12-08 08:00", // the TBD row, placed from the data date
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
      ["1", "2417", "2417 Harbor & Main Parking", "0"],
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
    // P6 needs dates on every activity: TBD is placed from the data date.
    expect(byName("Punch list")).toMatchObject({
      early_start_date: "2026-12-08 08:00",
      early_end_date: "2026-12-10 17:00",
    });
    // Late dates carry the float: 2.5 days rounds to 3 work days after the 23rd: 24th, 28th, 29th (Christmas and the weekend off).
    expect(byName("Deck released")).toMatchObject({
      late_start_date: "2026-12-29 17:00",
      late_end_date: "2026-12-29 17:00",
    });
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

  /**
   * Fields a P6 export always fills, taken from a real P6 18.8 export, plus the GUIDs on tables that have one.
   * Procore rejects a file with any of these empty ("Non-nullable field 'guid' in table 'PROJWBS'").
   */
  const REQUIRED: Record<string, string> = {
    CURRTYPE:
      "curr_id decimal_digit_cnt curr_symbol decimal_symbol digit_group_symbol pos_curr_fmt_type neg_curr_fmt_type curr_type curr_short_name group_digit_cnt base_exch_rate",
    OBS: "obs_id seq_num obs_name obs_descr guid",
    PROJECT:
      "proj_id fy_start_month_num rsrc_self_add_flag allow_complete_flag rsrc_multi_assign_flag checkout_flag project_flag step_complete_flag cost_qty_recalc_flag batch_sum_flag name_sep_char def_complete_pct_type proj_short_name clndr_id task_code_base task_code_step priority_num wbs_max_sum_level strgy_priority_num critical_drtn_hr_cnt def_cost_per_qty last_recalc_date plan_start_date plan_end_date scd_end_date add_date def_duration_type task_code_prefix guid def_qty_type add_by_name def_rate_type add_act_remain_flag act_this_per_link_flag def_task_type act_pct_link_flag critical_path_type task_code_prefix_flag def_rollup_dates_flag use_project_baseline_flag rem_target_link_flag reset_planned_flag allow_neg_act_flag sum_assign_level loaded_scope_level export_flag",
    CALENDAR:
      "clndr_id default_flag clndr_name last_chng_date clndr_type day_hr_cnt week_hr_cnt month_hr_cnt year_hr_cnt rsrc_private clndr_data",
    SCHEDOPTIONS:
      "schedoptions_id proj_id sched_outer_depend_type sched_open_critical_flag sched_lag_early_start_flag sched_retained_logic sched_setplantoforecast sched_float_type sched_calendar_on_relationship_lag sched_use_expect_end_flag sched_progress_override level_float_thrs_cnt level_outer_assign_flag level_outer_assign_priority level_over_alloc_pct level_within_float_flag level_keep_sched_date_flag level_all_rsrc_flag sched_use_project_end_date_for_float enable_multiple_longest_path_calc limit_multiple_longest_path_calc max_multiple_longest_path use_total_float_multiple_longest_paths LevelPriorityList",
    PROJWBS:
      "wbs_id proj_id obs_id seq_num est_wt proj_node_flag sum_data_flag status_code wbs_short_name wbs_name parent_wbs_id ev_user_pct ev_etc_user_value orig_cost indep_remain_total_cost ev_compute_type ev_etc_compute_type guid",
    TASK: "task_id proj_id wbs_id clndr_id phys_complete_pct rev_fdbk_flag est_wt lock_plan_flag auto_compute_act_flag complete_pct_type task_type duration_type status_code task_code task_name remain_drtn_hr_cnt act_work_qty remain_work_qty target_work_qty target_drtn_hr_cnt target_equip_qty act_equip_qty remain_equip_qty late_start_date late_end_date early_start_date early_end_date target_start_date target_end_date priority_type guid driving_path_flag act_this_per_work_qty act_this_per_equip_qty create_date update_date create_user update_user",
    TASKPRED:
      "task_pred_id task_id pred_task_id proj_id pred_proj_id pred_type lag_hr_cnt aref arls",
    RSRC: "rsrc_id clndr_id guid rsrc_seq_num rsrc_name rsrc_short_name def_qty_per_hr cost_qty_type active_flag curr_id rsrc_type",
    TASKRSRC:
      "taskrsrc_id task_id proj_id rsrc_id remain_qty target_qty target_qty_per_hr guid rsrc_type create_date",
    TASKMEMO: "memo_id task_id memo_type_id proj_id task_memo",
    MEMOTYPE: "memo_type_id seq_num memo_type",
  };

  it("fills every field P6 always fills, on every row of every table", () => {
    const empty: string[] = [];
    for (const [name, required] of Object.entries(REQUIRED)) {
      expect(x[name], name).toBeDefined();
      for (const [i, row] of x[name].entries())
        for (const f of required.split(" ")) {
          expect(f in row, `${name}.${f} column`).toBe(true);
          if (!row[f]) empty.push(`${name} row ${i + 1}: ${f}`);
        }
    }
    expect(empty).toEqual([]);
  });

  it("gives every GUID P6's 22-character form, unique and the same on every export", () => {
    const guids = Object.values(x)
      .flat()
      .map(r => r.guid)
      .filter((g): g is string => g !== undefined);
    expect(guids.length).toBeGreaterThan(10);
    for (const g of guids) expect(g).toMatch(/^[A-Za-z0-9+/]{22}$/);
    expect(new Set(guids).size).toBe(guids.length);
    const again = readXer(
      buildP6Xer({ ...input, projectId: "2417", today: "2027-02-01" })
    );
    expect(again.TASK.map(t => t.guid)).toEqual(x.TASK.map(t => t.guid));
    expect(again.PROJWBS.map(w => w.guid)).toEqual(x.PROJWBS.map(w => w.guid));
    expect(p6Guid("a")).not.toBe(p6Guid("b"));
  });
});
