/**
 * Schedule export to Primavera P6 (.xer).
 *
 * XER is P6's tab-delimited export, and what Procore's schedule import and most GCs' schedulers take without
 * any conversion. P6 has no summary activities: the app's summary rows become WBS nodes and their detail rows
 * the activities under them. What comes across: WBS, activity IDs (the app's WBS numbers), durations, the
 * scheduled dates as P6's early and planned dates, actual dates and percent complete, milestones, links with
 * type and lag, constraints, total float and critical marking, crews/equipment/companies as resources, notes,
 * and the job calendar with holidays and working Saturdays.
 *
 * A start the app holds for a reason P6 cannot see (a readiness gate, or a link to a task on another job) is
 * written as a Start On or After constraint on that date, with a note, as the MS Project export does.
 */
import {
  makeIsWorkDay,
  outlineRows,
  workingTimes,
  type MsProjectExportInput,
} from "./msProjectExport";

export type P6ExportInput = MsProjectExportInput & {
  /** Short project ID shown in P6 (job number). */
  projectId?: string;
};

const PRED_TYPE: Record<string, string> = {
  FS: "PR_FS",
  SS: "PR_SS",
  FF: "PR_FF",
  SF: "PR_SF",
};
const CONSTRAINT: Record<string, { type: string; finish: boolean }> = {
  snet: { type: "CS_MSOA", finish: false },
  mso: { type: "CS_MSO", finish: false },
  fnlt: { type: "CS_MEOB", finish: true },
  mfo: { type: "CS_MEO", finish: true },
};

const dayMs = 86_400_000;
const toUtc = (d: string) =>
  Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const isDay = (d: string | null | undefined): d is string =>
  !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (minutes: number) =>
  `${pad(Math.floor(minutes / 60))}:${pad(Math.round(minutes % 60))}`;
/** Day number P6 uses in calendar data: days since 1899-12-30. */
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const serial = (d: string) =>
  Math.round((toUtc(d) - Date.UTC(1899, 11, 30)) / dayMs);
const num = (n: number) => String(Math.round(n * 100) / 100);

/** One field: tabs and line breaks would break the row. */
const cell = (v: string | number | null | undefined) =>
  v === null || v === undefined ? "" : String(v).replace(/[\t\r\n]+/g, " ");

type Row = Record<string, string | number | null | undefined>;
function table(name: string, fields: string[], rows: Row[]): string {
  if (!rows.length) return "";
  return [
    `%T\t${name}`,
    `%F\t${fields.join("\t")}`,
    ...rows.map(r => `%R\t${fields.map(f => cell(r[f])).join("\t")}`),
  ].join("\r\n");
}

// Field lists as P6 writes them; empty fields are left blank.
const F = {
  CURRTYPE:
    "curr_id decimal_digit_cnt curr_symbol decimal_symbol digit_group_symbol pos_curr_fmt_type neg_curr_fmt_type curr_type curr_short_name group_digit_cnt base_exch_rate",
  MEMOTYPE:
    "memo_type_id seq_num eps_flag proj_flag wbs_flag task_flag memo_type",
  PROJECT:
    "proj_id fy_start_month_num rsrc_self_add_flag allow_complete_flag rsrc_multi_assign_flag checkout_flag project_flag step_complete_flag cost_qty_recalc_flag batch_sum_flag name_sep_char def_complete_pct_type proj_short_name acct_id orig_proj_id source_proj_id base_type_id clndr_id sum_base_proj_id task_code_base task_code_step priority_num wbs_max_sum_level strgy_priority_num last_checksum critical_drtn_hr_cnt def_cost_per_qty last_recalc_date plan_start_date plan_end_date scd_end_date add_date last_tasksum_date fcst_start_date def_duration_type task_code_prefix guid def_qty_type add_by_name web_local_root_path proj_url def_rate_type add_act_remain_flag act_this_per_link_flag def_task_type act_pct_link_flag critical_path_type task_code_prefix_flag def_rollup_dates_flag use_project_baseline_flag rem_target_link_flag reset_planned_flag allow_neg_act_flag sum_assign_level last_fin_dates_id fintmpl_id last_baseline_update_date cr_external_key apply_actuals_date last_schedule_date location_id loaded_scope_level export_flag new_fin_dates_id baselines_to_export baseline_names_to_export next_data_date close_period_flag sum_refresh_date trsrcsum_loaded sumtask_loaded",
  OBS: "obs_id parent_obs_id guid seq_num obs_name obs_descr",
  SCHEDOPTIONS:
    "schedoptions_id proj_id sched_outer_depend_type sched_open_critical_flag sched_lag_early_start_flag sched_retained_logic sched_setplantoforecast sched_float_type sched_calendar_on_relationship_lag sched_use_expect_end_flag sched_progress_override level_float_thrs_cnt level_outer_assign_flag level_outer_assign_priority level_over_alloc_pct level_within_float_flag level_keep_sched_date_flag level_all_rsrc_flag sched_use_project_end_date_for_float enable_multiple_longest_path_calc limit_multiple_longest_path_calc max_multiple_longest_path use_total_float_multiple_longest_paths key_activity_for_multiple_longest_paths LevelPriorityList",
  CALENDAR:
    "clndr_id default_flag clndr_name proj_id base_clndr_id last_chng_date clndr_type day_hr_cnt week_hr_cnt month_hr_cnt year_hr_cnt rsrc_private clndr_data",
  PROJWBS:
    "wbs_id proj_id obs_id seq_num est_wt proj_node_flag sum_data_flag status_code wbs_short_name wbs_name phase_id parent_wbs_id ev_user_pct ev_etc_user_value orig_cost indep_remain_total_cost ann_dscnt_rate_pct dscnt_period_type indep_remain_work_qty anticip_start_date anticip_end_date ev_compute_type ev_etc_compute_type guid tmpl_guid plan_open_state",
  RSRC: "rsrc_id parent_rsrc_id clndr_id role_id shift_id user_id pobs_id guid rsrc_seq_num email_addr employee_code office_phone other_phone rsrc_name rsrc_short_name rsrc_title_name def_qty_per_hr cost_qty_type ot_factor active_flag auto_compute_act_flag def_cost_qty_link_flag ot_flag curr_id unit_id rsrc_type location_id rsrc_notes load_tasks_flag level_flag last_checksum",
  TASK: "task_id proj_id wbs_id clndr_id phys_complete_pct rev_fdbk_flag est_wt lock_plan_flag auto_compute_act_flag complete_pct_type task_type duration_type status_code task_code task_name rsrc_id total_float_hr_cnt free_float_hr_cnt remain_drtn_hr_cnt act_work_qty remain_work_qty target_work_qty target_drtn_hr_cnt target_equip_qty act_equip_qty remain_equip_qty cstr_date act_start_date act_end_date late_start_date late_end_date expect_end_date early_start_date early_end_date restart_date reend_date target_start_date target_end_date rem_late_start_date rem_late_end_date cstr_type priority_type suspend_date resume_date float_path float_path_order guid tmpl_guid cstr_date2 cstr_type2 driving_path_flag act_this_per_work_qty act_this_per_equip_qty external_early_start_date external_late_end_date create_date update_date create_user update_user location_id",
  TASKMEMO: "memo_id task_id memo_type_id proj_id task_memo",
  TASKPRED:
    "task_pred_id task_id pred_task_id proj_id pred_proj_id pred_type lag_hr_cnt comments float_path aref arls",
  TASKRSRC:
    "taskrsrc_id task_id proj_id cost_qty_link_flag role_id acct_id rsrc_id pobs_id skill_level remain_qty target_qty remain_qty_per_hr target_lag_drtn_hr_cnt target_qty_per_hr act_ot_qty act_reg_qty relag_drtn_hr_cnt ot_factor cost_per_qty target_cost act_reg_cost act_ot_cost remain_cost act_start_date act_end_date restart_date reend_date target_start_date target_end_date rem_late_start_date rem_late_end_date rollup_dates_flag target_crv remain_crv actual_crv ts_pend_act_end_flag guid rate_type act_this_per_cost act_this_per_qty curv_id rsrc_type cost_per_qty_source_type create_user create_date has_rsrchours taskrsrc_sum_id",
} as const;
const fields = (k: keyof typeof F) => F[k].split(" ");

/** XER text. P6 reads it as Windows-1252; use xerBytes to get the file contents. */
export function buildP6Xer(input: P6ExportInput): string {
  const cal = input.calendar;
  const periods = workingTimes(cal.hoursPerDay);
  const hpd = periods.reduce((sum, [a, b]) => sum + b - a, 0) / 60;
  const dayStart = hhmm(periods[0][0]);
  const dayFinish = hhmm(periods[periods.length - 1][1]);
  const at = (d: string, finish = false) =>
    `${d} ${finish ? dayFinish : dayStart}`;
  const isWorkDay = makeIsWorkDay(cal);
  /** Move n work days (n may be negative); n = 0 lands on the next work day. */
  const addWork = (d: string, n: number) => {
    let t = toUtc(d);
    const step = n < 0 ? -dayMs : dayMs;
    for (let i = 0; i < 400 && !isWorkDay(fromUtc(t)); i++) t += dayMs;
    for (
      let left = Math.abs(Math.round(n)), i = 0;
      left > 0 && i < 20000;
      i++
    ) {
      t += step;
      if (isWorkDay(fromUtc(t))) left--;
    }
    return fromUtc(t);
  };
  const workDaysBetween = (from: string, to: string) => {
    let n = 0;
    for (
      let t = toUtc(from), i = 0;
      t <= toUtc(to) && i < 20000;
      t += dayMs, i++
    )
      if (isWorkDay(fromUtc(t))) n++;
    return n;
  };
  const scheduleEnd =
    input.tasks
      .flatMap(t => [t.finishDate, t.actualFinish])
      .filter(isDay)
      .sort()
      .pop() ?? input.today;
  const now = (input.createdAt ?? `${input.today}T00:00`)
    .slice(0, 16)
    .replace("T", " ");

  const { ordered, children } = outlineRows(input.tasks);
  const isWbs = (id: number) => !!children.get(id)?.length;
  const inFile = new Set(ordered.map(r => r.task.id));

  // WBS: the project node, then one node per summary row.
  const wbsId = new Map<number, number>();
  const wbsRows: Row[] = [];
  const wbsBase = {
    proj_id: 1,
    est_wt: 1,
    sum_data_flag: "Y",
    status_code: "WS_Open",
    ev_user_pct: 6,
    ev_etc_user_value: 0.88,
    orig_cost: "0.0000",
    indep_remain_total_cost: "0.0000",
    indep_remain_work_qty: 0,
    ev_compute_type: "EC_Cmp_pct",
    ev_etc_compute_type: "EE_PF_cpi",
    obs_id: 1,
  };
  const projectCode =
    (input.projectId || input.title)
      .replace(/[^\w .-]/g, "")
      .trim()
      .slice(0, 20) || "SBPRO";
  wbsRows.push({
    ...wbsBase,
    wbs_id: 1,
    seq_num: 0,
    proj_node_flag: "Y",
    wbs_short_name: projectCode,
    wbs_name: input.title.slice(0, 100),
    // In a P6 export this points at the EPS node, which is not in the file.
    parent_wbs_id: 0,
    guid: p6Guid(`${projectCode}|wbs|project`),
  });
  const parentWbs = (parentId: number | null) =>
    (parentId != null && wbsId.get(parentId)) || 1;
  for (const { task: t, outline } of ordered) {
    if (!isWbs(t.id)) continue;
    const id = wbsRows.length + 1;
    wbsId.set(t.id, id);
    const code = (t.wbs?.trim() || outline).split(".").pop()!.slice(0, 20);
    wbsRows.push({
      ...wbsBase,
      wbs_id: id,
      seq_num: wbsRows.length,
      proj_node_flag: "N",
      wbs_short_name: code,
      wbs_name: t.name.slice(0, 100),
      parent_wbs_id: parentWbs(t.parentId),
      guid: p6Guid(`${projectCode}|wbs|${t.id}`),
    });
  }

  // Activities.
  const taskId = new Map<number, number>();
  const usedCodes = new Set<string>();
  const taskRows: Row[] = [];
  const memoRows: Row[] = [];
  const hoursById = new Map<number, number>();
  const lateStartById = new Map<number, string>();
  const datesById = new Map<
    number,
    { start: string | null; finish: string | null }
  >();
  let firstDate: string | null = null,
    lastDate: string | null = null;
  for (const { task: t, outline } of ordered) {
    if (isWbs(t.id)) continue;
    const id = 1000 + taskRows.length + 1;
    taskId.set(t.id, id);
    let code = (t.wbs?.trim() || outline).slice(0, 40);
    if (usedCodes.has(code)) code = `A${id}`;
    usedCodes.add(code);

    const milestone = t.kind === "milestone";
    const tbd = !!t.datesTbd || !isDay(t.startDate);
    const pct = Math.round(Math.min(100, Math.max(0, t.percentComplete)));
    const done = pct >= 100;
    const started = done || pct > 0 || isDay(t.actualStart);
    const hours = milestone ? 0 : Math.max(0, t.durationDays) * hpd;
    hoursById.set(t.id, hours);
    // P6 needs dates on every activity: a TBD row is placed from the data date and says so in its notes.
    const start = tbd ? addWork(input.today, 0) : t.startDate!;
    const finish = tbd
      ? addWork(
          start,
          Math.max(0, Math.ceil(milestone ? 0 : t.durationDays) - 1)
        )
      : isDay(t.finishDate)
        ? t.finishDate
        : start;
    datesById.set(t.id, { start, finish });
    for (const d of [start, finish, t.actualStart, t.actualFinish])
      if (isDay(d)) {
        if (!firstDate || d < firstDate) firstDate = d;
        if (!lastDate || d > lastDate) lastDate = d;
      }

    const notes: string[] = [];
    if (t.description?.trim()) notes.push(t.description.trim());
    if (t.location?.trim()) notes.push(`Location: ${t.location.trim()}`);
    let constraint: { type: string; finish: boolean } | null =
      CONSTRAINT[t.constraintType] ?? null;
    let constraintDate =
      constraint && isDay(t.constraintDate) ? t.constraintDate : null;
    if (!constraintDate) constraint = null;
    const driver = t.driver ?? "";
    const externalPred =
      driver.startsWith("pred:") && !inFile.has(Number(driver.split(":")[1]));
    if (
      !constraint &&
      !tbd &&
      !started &&
      t.schedulingMode !== "manual" &&
      (driver.startsWith("gate:") || externalPred)
    ) {
      constraint = CONSTRAINT.snet;
      constraintDate = start;
      notes.push(
        driver.startsWith("gate:")
          ? "SteelBuild Pro: start held by a readiness gate (material, approvals or similar). Exported as Start On or After."
          : "SteelBuild Pro: start driven by a task on another job. Exported as Start On or After."
      );
    }
    if (tbd) notes.push("SteelBuild Pro: dates to be determined.");
    if (notes.length)
      memoRows.push({
        memo_id: memoRows.length + 1,
        task_id: id,
        memo_type_id: 1,
        proj_id: 1,
        task_memo: `<html><body>${notes
          .map(n =>
            n.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          )
          .join("<br>")}</body></html>`,
      });

    const startAt = at(start, milestone);
    const finishAt = at(finish, true);
    // Late dates: early dates pushed by total float (equal to early when float is unknown).
    // Unknown float is not zero float: without it the activity is free to the last finish in the schedule.
    const floatDays = done
      ? 0
      : t.totalFloat != null
        ? Math.max(0, Math.round(t.totalFloat))
        : Math.max(0, workDaysBetween(finish, scheduleEnd) - 1);
    const lateStart = at(addWork(start, floatDays), milestone);
    const lateFinish = at(addWork(finish, floatDays), true);
    lateStartById.set(t.id, lateStart);
    const remaining = done ? 0 : started ? hours * (1 - pct / 100) : hours;
    taskRows.push({
      task_id: id,
      proj_id: 1,
      wbs_id: parentWbs(t.parentId),
      clndr_id: 1,
      phys_complete_pct: pct,
      rev_fdbk_flag: "N",
      est_wt: 1,
      lock_plan_flag: "N",
      auto_compute_act_flag: "N",
      complete_pct_type: "CP_Phys",
      task_type: milestone ? "TT_FinMile" : "TT_Task",
      duration_type: "DT_FixedDrtn",
      status_code: done ? "TK_Complete" : started ? "TK_Active" : "TK_NotStart",
      task_code: code,
      task_name: t.name.slice(0, 120) || "(no name)",
      total_float_hr_cnt:
        t.totalFloat == null || done ? "" : num(t.totalFloat * hpd),
      remain_drtn_hr_cnt: num(remaining),
      act_work_qty: 0,
      remain_work_qty: 0,
      target_work_qty: 0,
      target_drtn_hr_cnt: num(hours),
      target_equip_qty: 0,
      act_equip_qty: 0,
      remain_equip_qty: 0,
      cstr_date:
        constraint && constraintDate
          ? at(constraintDate, constraint.finish)
          : "",
      cstr_type: constraint?.type ?? "",
      act_start_date:
        started && isDay(t.actualStart ?? start)
          ? at((t.actualStart ?? start)!, milestone)
          : "",
      act_end_date:
        done && isDay(t.actualFinish ?? finish)
          ? at((t.actualFinish ?? finish)!, true)
          : "",
      early_start_date: startAt,
      early_end_date: finishAt,
      restart_date: done ? "" : startAt,
      reend_date: done ? "" : finishAt,
      target_start_date: startAt,
      target_end_date: finishAt,
      late_start_date: lateStart,
      late_end_date: lateFinish,
      rem_late_start_date: done ? "" : lateStart,
      rem_late_end_date: done ? "" : lateFinish,
      guid: p6Guid(`${projectCode}|task|${t.id}`),
      create_date: now,
      update_date: now,
      create_user: "admin",
      update_user: "admin",
      priority_type: "PT_Normal",
      driving_path_flag: t.isCritical ? "Y" : "N",
      act_this_per_work_qty: 0,
      act_this_per_equip_qty: 0,
    });
  }

  // Links between activities in the file; links to summary rows have no P6 equivalent.
  const predRows: Row[] = input.dependencies
    .filter(l => taskId.has(l.predecessorId) && taskId.has(l.successorId))
    .map((l, i) => ({
      task_pred_id: i + 1,
      task_id: taskId.get(l.successorId)!,
      pred_task_id: taskId.get(l.predecessorId)!,
      proj_id: 1,
      pred_proj_id: 1,
      pred_type: PRED_TYPE[l.type] ?? "PR_FS",
      lag_hr_cnt: num(l.lagDays * hpd),
      aref: at(input.today),
      arls: lateStartById.get(l.successorId) ?? at(input.today),
    }));

  // Resources.
  const rsrc = new Map<string, number>();
  const rsrcRows: Row[] = [];
  const assignRows: Row[] = [];
  for (const a of input.assignments ?? []) {
    const tid = taskId.get(a.taskId);
    const name = a.resource.trim().slice(0, 100);
    if (!tid || !name) continue;
    let rid = rsrc.get(name);
    if (!rid) {
      rid = rsrc.size + 1;
      rsrc.set(name, rid);
      rsrcRows.push({
        rsrc_id: rid,
        rsrc_seq_num: rid,
        rsrc_name: name,
        rsrc_short_name: `RSRC-${rid}`,
        clndr_id: 1,
        guid: p6Guid(`${projectCode}|rsrc|${name}`),
        def_qty_per_hr: 1,
        cost_qty_type: "QT_Hour",
        active_flag: "Y",
        auto_compute_act_flag: "Y",
        def_cost_qty_link_flag: "Y",
        ot_flag: "N",
        curr_id: 1,
        rsrc_type: "RT_Labor",
      });
    }
    const units = Math.max(0, a.allocationPct) / 100;
    const hours = hoursById.get(a.taskId) ?? 0;
    const d = datesById.get(a.taskId);
    assignRows.push({
      taskrsrc_id: assignRows.length + 1,
      task_id: tid,
      proj_id: 1,
      cost_qty_link_flag: "Y",
      rsrc_id: rid,
      remain_qty: num(units * hours),
      target_qty: num(units * hours),
      remain_qty_per_hr: num(units),
      target_qty_per_hr: num(units),
      act_reg_qty: 0,
      target_cost: "0.0000",
      target_start_date: d?.start ? at(d.start) : "",
      target_end_date: d?.finish ? at(d.finish, true) : "",
      restart_date: d?.start ? at(d.start) : "",
      reend_date: d?.finish ? at(d.finish, true) : "",
      guid: p6Guid(`${projectCode}|taskrsrc|${a.taskId}|${name}`),
      create_user: "admin",
      create_date: now,
      rollup_dates_flag: "Y",
      ts_pend_act_end_flag: "N",
      rate_type: "COST_PER_QTY",
      act_this_per_cost: "0.0000",
      act_this_per_qty: 0,
      rsrc_type: "RT_Labor",
      cost_per_qty_source_type: "ST_Rsrc",
    });
  }

  // Calendar. P6 day numbers: 1 = Sunday … 7 = Saturday; the app's ISO weekdays are 1 = Monday … 7 = Sunday.
  const work = periods
    .map(([a, b], i) => `(0||${i}(f|${hhmm(b)}|s|${hhmm(a)})())`)
    .join("");
  const days = [1, 2, 3, 4, 5, 6, 7]
    .map(d => {
      const iso = d === 1 ? 7 : d - 1;
      return `(0||${d}()(${cal.workDays.includes(iso) ? work : ""}))`;
    })
    .join("");
  const exceptions = [
    ...cal.holidays
      .filter(h => isDay(h.date))
      .map(h => ({ date: h.date, works: false })),
    ...(cal.workingDates ?? [])
      .filter(isDay)
      .map(date => ({ date, works: true })),
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e, i) => `(0||${i}(d|${serial(e.date)})(${e.works ? work : ""}))`)
    .join("");
  const perWeek = cal.workDays.length || 5;
  const clndrData = `(0||CalendarData()((0||DaysOfWeek()(${days}))(0||Exceptions()(${exceptions}))))`;

  const projectStart = firstDate ?? input.today;
  const projectFinish = lastDate ?? projectStart;
  const created = `${input.today} 00:00`;
  // The scheduling options P6 writes with every project.
  const schedOptions: Row = {
    schedoptions_id: 1,
    proj_id: 1,
    sched_outer_depend_type: "SD_Both",
    sched_open_critical_flag: "N",
    sched_lag_early_start_flag: "Y",
    sched_retained_logic: "Y",
    sched_setplantoforecast: "N",
    sched_float_type: "FT_FF",
    sched_calendar_on_relationship_lag: "rcal_Predecessor",
    sched_use_expect_end_flag: "Y",
    sched_progress_override: "N",
    level_float_thrs_cnt: 0,
    level_outer_assign_flag: "N",
    level_outer_assign_priority: 5,
    level_over_alloc_pct: 25,
    level_within_float_flag: "N",
    level_keep_sched_date_flag: "Y",
    level_all_rsrc_flag: "Y",
    sched_use_project_end_date_for_float: "Y",
    enable_multiple_longest_path_calc: "N",
    limit_multiple_longest_path_calc: "Y",
    max_multiple_longest_path: 10,
    use_total_float_multiple_longest_paths: "Y",
    LevelPriorityList: "priority_type,ASC",
  };

  return (
    [
      `ERMHDR\t19.12\t${input.today}\tProject\tadmin\tadmin\tdbxDatabaseNoName\tProject Management\tUSD`,
      table("CURRTYPE", fields("CURRTYPE"), [
        {
          curr_id: 1,
          decimal_digit_cnt: 2,
          curr_symbol: "$",
          decimal_symbol: ".",
          digit_group_symbol: ",",
          pos_curr_fmt_type: "#1.1",
          neg_curr_fmt_type: "(#1.1)",
          curr_type: "US Dollar",
          curr_short_name: "USD",
          group_digit_cnt: 3,
          base_exch_rate: 1,
        },
      ]),
      table("MEMOTYPE", fields("MEMOTYPE"), [
        {
          memo_type_id: 1,
          seq_num: 1,
          eps_flag: "Y",
          proj_flag: "Y",
          wbs_flag: "Y",
          task_flag: "Y",
          memo_type: "Notes",
        },
      ]),
      table("OBS", fields("OBS"), [
        {
          obs_id: 1,
          guid: p6Guid(`${projectCode}|obs`),
          seq_num: 0,
          obs_name: "Enterprise",
          obs_descr: "<HTML><BODY></BODY></HTML>",
        },
      ]),
      table("PROJECT", fields("PROJECT"), [
        {
          proj_id: 1,
          fy_start_month_num: 1,
          rsrc_self_add_flag: "Y",
          allow_complete_flag: "Y",
          rsrc_multi_assign_flag: "Y",
          checkout_flag: "N",
          project_flag: "Y",
          step_complete_flag: "N",
          cost_qty_recalc_flag: "N",
          batch_sum_flag: "Y",
          name_sep_char: ".",
          def_complete_pct_type: "CP_Phys",
          proj_short_name: projectCode,
          clndr_id: 1,
          task_code_base: 1000,
          task_code_step: 10,
          priority_num: 10,
          wbs_max_sum_level: 0,
          strgy_priority_num: 100,
          critical_drtn_hr_cnt: 0,
          def_cost_per_qty: "0.0000",
          last_recalc_date: at(input.today),
          plan_start_date: at(projectStart),
          plan_end_date: at(projectFinish, true),
          guid: p6Guid(`${projectCode}|project`),
          scd_end_date: at(projectFinish, true),
          add_date: created,
          def_duration_type: "DT_FixedDrtn",
          task_code_prefix: "A",
          def_qty_type: "QT_Hour",
          add_by_name: "SteelBuild Pro",
          def_rate_type: "COST_PER_QTY",
          add_act_remain_flag: "N",
          act_this_per_link_flag: "Y",
          def_task_type: "TT_Task",
          act_pct_link_flag: "N",
          critical_path_type: "CT_TotFloat",
          task_code_prefix_flag: "Y",
          def_rollup_dates_flag: "Y",
          use_project_baseline_flag: "Y",
          rem_target_link_flag: "Y",
          reset_planned_flag: "N",
          allow_neg_act_flag: "N",
          sum_assign_level: "SL_Taskrsrc",
          loaded_scope_level: 7,
          export_flag: "Y",
        },
      ]),
      table("CALENDAR", fields("CALENDAR"), [
        {
          clndr_id: 1,
          default_flag: "Y",
          clndr_name: "Job calendar",
          clndr_type: "CA_Base",
          last_chng_date: created,
          day_hr_cnt: num(hpd),
          week_hr_cnt: num(hpd * perWeek),
          month_hr_cnt: num((hpd * perWeek * 52) / 12),
          year_hr_cnt: num(hpd * perWeek * 52),
          rsrc_private: "N",
          clndr_data: clndrData,
        },
      ]),
      table("SCHEDOPTIONS", fields("SCHEDOPTIONS"), [schedOptions]),
      table("PROJWBS", fields("PROJWBS"), wbsRows),
      table("RSRC", fields("RSRC"), rsrcRows),
      table("TASK", fields("TASK"), taskRows),
      table("TASKMEMO", fields("TASKMEMO"), memoRows),
      table("TASKPRED", fields("TASKPRED"), predRows),
      table("TASKRSRC", fields("TASKRSRC"), assignRows),
      "%E",
    ]
      .filter(Boolean)
      .join("\r\n") + "\r\n"
  );
}

/**
 * A P6 GUID: 16 bytes as 22 characters of base64. Made from a hash of the key, so the same job, task or
 * resource gets the same GUID on every export and a re-import updates rather than duplicates.
 */
export function p6Guid(key: string): string {
  // cyrb128: four 32-bit lanes.
  let h1 = 1779033703,
    h2 = 3144134277,
    h3 = 1013904242,
    h4 = 2773480762;
  for (let i = 0; i < key.length; i++) {
    const k = key.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  const bytes: number[] = [];
  for (const h of [h1, h2, h3, h4])
    bytes.push((h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
  const abc =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < 16; i += 3) {
    const n =
      (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63];
    if (i + 1 < 16) out += abc[(n >> 6) & 63];
    if (i + 2 < 16) out += abc[n & 63];
  }
  return out;
}

// Windows-1252 bytes 0x80–0x9F.
const CP1252: Record<string, number> = {
  "€": 0x80,
  "‚": 0x82,
  ƒ: 0x83,
  "„": 0x84,
  "…": 0x85,
  "†": 0x86,
  "‡": 0x87,
  ˆ: 0x88,
  "‰": 0x89,
  Š: 0x8a,
  "‹": 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "–": 0x96,
  "—": 0x97,
  "˜": 0x98,
  "™": 0x99,
  š: 0x9a,
  "›": 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
};
/** The XER as P6 expects it on disk: Windows-1252, with characters it cannot hold written as "?". */
export function xerBytes(xer: string): Uint8Array {
  const out: number[] = [];
  for (const ch of xer) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else out.push(CP1252[ch] ?? 0x3f);
  }
  return Uint8Array.from(out);
}
