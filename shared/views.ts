import { z } from "zod";
import { VIEW_LISTS, type ViewList } from "./prefs";

export type ViewConfig = {
  columns: string[];
  filters: Record<string, unknown>;
  sort?: { field: string; dir: "asc" | "desc" };
  groupBy?: string;
};
export type ViewColumn = {
  id: string;
  label: string;
  defaultVisible: boolean;
  sortable: boolean;
  groupable: boolean;
};
const col = (
  id: string,
  label: string,
  sortable = true,
  groupable = false
): ViewColumn => ({ id, label, defaultVisible: true, sortable, groupable });
/** IDs are stable storage keys, not translated labels. Action/selection cells remain pinned outside this catalog. */
export const VIEW_COLUMNS: Record<ViewList, ViewColumn[]> = {
  jobs: [
    col("code", "Job #"),
    col("name", "Job"),
    col("projectType", "Type", true, true),
    col("state", "State", true, true),
    col("manager", "PM", true, true),
    col("gc", "GC", true, true),
    col("fabricator", "Fabricator", true, true),
    col("percentComplete", "Complete"),
    col("tons", "Erected / planned"),
    col("scheduleHealth", "Schedule", true, true),
    col("costHealth", "Cost"),
    col("deadline", "Deadline"),
    col("projectedFinish", "Proj. finish"),
    col("openLogs", "Open logs"),
    col("delayedLogs", "Delayed logs"),
    col("lateDeliveries", "Late loads"),
  ],
  tasks: [
    col("wbs", "WBS"),
    col("name", "Sequence / task"),
    col("location", "Location", true, true),
    col("durationDays", "Duration"),
    col("effortHours", "Effort"),
    col("startDate", "Start"),
    col("finishDate", "Finish"),
    col("constraintType", "Constraint", true, true),
    col("predecessors", "Predecessors", false),
    col("assignments", "Assignments", false),
    col("percentComplete", "Complete"),
    col("status", "Status", true, true),
    col("scheduleHealth", "Schedule", true, true),
    col("isCritical", "CP"),
    col("tons", "Tons erected / planned"),
  ],
  logs: [
    col("label", "Number"),
    col("projectCode", "Job", true, true),
    col("title", "Title"),
    col("state", "State", true, true),
    col("priority", "Priority", true, true),
    col("assigneeName", "Assignee", true, true),
    col("responsibleParty", "Responsible party", true, true),
    col("dueDate", "Due / SLA"),
    col("age", "Age days"),
    col("customFields", "Custom fields", false),
  ],
  deliveries: [
    col("loadNumber", "Load #"),
    col("sequence", "Sequence", true, true),
    col("fabricatorName", "Fabricator", true, true),
    col("needDate", "Need on site"),
    col("promisedDate", "Promised"),
    col("shippedDate", "Shipped"),
    col("receivedDate", "Received"),
    col("tons", "Tons"),
    col("pieces", "Pieces"),
    col("ticketNumber", "Ticket #"),
    col("status", "Status", true, true),
    col("risk", "Risk", true, true),
    col("notes", "Notes", false),
  ],
  drawings: [
    col("sheetNumber", "Sheet"),
    col("title", "Title"),
    col("sequence", "Sequence", true, true),
    col("currentRev", "Rev"),
    col("status", "Status", true, true),
    col("sentDate", "Sent"),
    col("returnedDate", "Back"),
    col("ballInCourt", "Ball in court", true, true),
  ],
  timesheet: [
    col("job", "Job / task / log item", true, true),
    col("timeCode", "Time code", true, true),
    ...["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map(d =>
      col(d, d.charAt(0).toUpperCase() + d.slice(1), false)
    ),
    col("total", "Total"),
  ],
};
const text = z.string().max(300);
const idFilter = z
  .string()
  .max(30)
  .regex(/^(all|none|[1-9]\d*)$/)
  .nullable();
export const VIEW_FILTERS = {
  jobs: z
    .object({
      states: z
        .array(z.enum(["active", "draft", "on_hold", "completed", "cancelled"]))
        .max(10)
        .optional(),
      workspace: idFilter.optional(),
      search: text.optional(),
    })
    .strict(),
  tasks: z
    .object({
      kind: z.enum(["sequence", "task", "milestone"]).nullable().optional(),
      status: z
        .enum(["not_started", "in_progress", "done", "blocked"])
        .nullable()
        .optional(),
      health: z
        .enum([
          "delayed",
          "at_risk",
          "on_track",
          "blocked",
          "future",
          "done",
          "not_active",
        ])
        .nullable()
        .optional(),
      assignee: idFilter.optional(),
      critical: z.boolean().optional(),
      search: text.optional(),
      mode: z.enum(["tree", "flat"]).optional(),
    })
    .strict(),
  logs: z
    .object({
      category: z.enum(["open", "closed", "all"]).optional(),
      assignee: idFilter.optional(),
      jobFilter: idFilter.optional(),
      search: text.optional(),
    })
    .strict(),
  deliveries: z
    .object({
      sequence: idFilter.optional(),
      risk: z.enum(["all", "late", "at_risk", "received", "ok"]).optional(),
      search: text.optional(),
    })
    .strict(),
  drawings: z
    .object({
      status: z.enum(["DET", "REV", "RR", "HOLD", "REL"]).nullable().optional(),
      seq: idFilter.optional(),
      setFilter: idFilter.optional(),
      pendingOnly: z.boolean().optional(),
      lateOnly: z.boolean().optional(),
      search: text.optional(),
    })
    .strict(),
  timesheet: z.object({ jobFilter: idFilter.optional() }).strict(),
} satisfies Record<ViewList, z.ZodType>;
export const VIEW_FILTER_KEYS = Object.fromEntries(
  VIEW_LISTS.map(key => [key, Object.keys(VIEW_FILTERS[key].shape)])
) as Record<ViewList, string[]>;
export const VIEW_GROUPS = (list: ViewList) => [
  ...VIEW_COLUMNS[list]
    .filter(c => c.groupable)
    .map(c => ({ id: c.id, label: c.label })),
  ...(list === "drawings" ? [{ id: "set", label: "Drawing set" }] : []),
];
export function builtInView(list: ViewList): ViewConfig {
  const filters: Record<ViewList, Record<string, unknown>> = {
    jobs: {
      states: ["active", "draft", "on_hold"],
      workspace: null,
      search: "",
    },
    tasks: {
      kind: null,
      status: null,
      health: null,
      assignee: null,
      critical: false,
      search: "",
      mode: "tree",
    },
    logs: { category: "open", assignee: "all", jobFilter: "all", search: "" },
    deliveries: { sequence: "all", risk: "all", search: "" },
    drawings: {
      status: null,
      seq: null,
      setFilter: null,
      pendingOnly: false,
      lateOnly: false,
      search: "",
    },
    timesheet: { jobFilter: "all" },
  };
  return {
    columns: VIEW_COLUMNS[list].filter(c => c.defaultVisible).map(c => c.id),
    filters: filters[list],
    ...(list === "jobs"
      ? { sort: { field: "code", dir: "asc" as const } }
      : {}),
    ...(list === "drawings" ? { groupBy: "set" } : {}),
  };
}
/** Strict for new writes; tolerant reads use normalizeView below. JSON storage bounded to 16 KB. */
export function viewConfigSchema(list: ViewList) {
  return z
    .object({
      columns: z
        .array(
          z
            .string()
            .max(64)
            .refine(
              id => VIEW_COLUMNS[list].some(c => c.id === id),
              "Unknown column"
            )
        )
        .min(1)
        .max(32)
        .refine(ids => new Set(ids).size === ids.length, "Duplicate columns"),
      filters: VIEW_FILTERS[list],
      sort: z
        .object({
          field: z
            .string()
            .refine(
              id => VIEW_COLUMNS[list].some(c => c.id === id && c.sortable),
              "Column is not sortable"
            ),
          dir: z.enum(["asc", "desc"]),
        })
        .strict()
        .optional(),
      groupBy: z
        .string()
        .refine(
          id => VIEW_GROUPS(list).some(c => c.id === id),
          "Unknown grouping"
        )
        .optional(),
    })
    .strict()
    .refine(c => JSON.stringify(c).length <= 16_384, "View is too large");
}
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
/** Ignore stale keys and invalid leaves without throwing, including corrupted historical JSON. */
export function normalizeView(list: ViewList, raw: unknown): ViewConfig {
  const base = builtInView(list),
    value = object(raw);
  const columns = Array.isArray(value.columns)
    ? [
        ...new Set(
          value.columns.filter(
            (id): id is string =>
              typeof id === "string" &&
              VIEW_COLUMNS[list].some(c => c.id === id)
          )
        ),
      ]
    : base.columns;
  const filters: Record<string, unknown> = { ...base.filters };
  for (const [key, schema] of Object.entries(VIEW_FILTERS[list].shape)) {
    const parsed = schema.safeParse(object(value.filters)[key]);
    if (parsed.success && parsed.data !== undefined) filters[key] = parsed.data;
  }
  const sort = object(value.sort);
  return {
    columns: columns.length ? columns : base.columns,
    filters,
    ...(VIEW_COLUMNS[list].some(c => c.id === sort.field && c.sortable) &&
    (sort.dir === "asc" || sort.dir === "desc")
      ? { sort: { field: sort.field as string, dir: sort.dir } }
      : {}),
    ...(VIEW_GROUPS(list).some(c => c.id === value.groupBy)
      ? { groupBy: value.groupBy as string }
      : {}),
  };
}
export type ValueGetter<T> = (row: T, field: string) => unknown;
const defaultValue = <T>(row: T, field: string): unknown => object(row)[field];
export function sortRows<T>(
  rows: readonly T[],
  sort: ViewConfig["sort"],
  get: ValueGetter<T> = defaultValue
): T[] {
  if (!sort) return [...rows];
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const av = get(a.row, sort.field),
        bv = get(b.row, sort.field);
      const cmp =
        av == null
          ? bv == null
            ? 0
            : 1
          : bv == null
            ? -1
            : typeof av === "number" && typeof bv === "number"
              ? av - bv
              : String(av).localeCompare(String(bv), undefined, {
                  numeric: true,
                  sensitivity: "base",
                });
      return (sort.dir === "desc" ? -cmp : cmp) || a.i - b.i;
    })
    .map(x => x.row);
}
export function groupRows<T>(
  rows: readonly T[],
  groupBy?: string,
  get: ValueGetter<T> = defaultValue
): { key: string; label: string; rows: T[]; count: number }[] {
  if (!groupBy)
    return [{ key: "", label: "", rows: [...rows], count: rows.length }];
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const v = get(row, groupBy),
      key = v == null || v === "" ? "Unassigned" : String(v);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return Array.from(groups, ([key, rows]) => ({
    key,
    label: key,
    rows,
    count: rows.length,
  }));
}
/** Pure list filter helper; callers can supply computed aliases (manager names, sequence names, etc.).
 * Screens with domain-specific filtering keep their existing filters and use sort/group helpers only. */
export function filterRows<T>(
  list: ViewList,
  rows: readonly T[],
  raw: unknown,
  get: ValueGetter<T> = defaultValue
): T[] {
  const f = normalizeView(list, { filters: raw }).filters;
  const eq = (row: T, key: string, field = key) =>
    f[key] == null ||
    f[key] === "all" ||
    f[key] === "" ||
    (f[key] === "none"
      ? get(row, field) == null
      : String(get(row, field)) === String(f[key]));
  return rows.filter(row => {
    if (
      f.search &&
      !JSON.stringify(row)
        .toLowerCase()
        .includes(String(f.search).toLowerCase())
    )
      return false;
    if (list === "jobs")
      return (
        (f.states as string[]).includes(String(get(row, "state"))) &&
        eq(row, "workspace", "workspaceId")
      );
    if (list === "deliveries")
      return eq(row, "sequence", "sequenceTaskId") && eq(row, "risk");
    if (list === "timesheet") return eq(row, "jobFilter", "projectId");
    if (list === "tasks")
      return (
        eq(row, "kind") &&
        eq(row, "status") &&
        eq(row, "health", "scheduleHealth") &&
        (!f.critical || !!get(row, "isCritical")) &&
        eq(row, "assignee", "assigneeId")
      );
    if (list === "logs")
      return (
        eq(row, "assignee", "assigneeId") &&
        eq(row, "jobFilter", "projectId") &&
        (f.category === "all" ||
          (f.category === "closed"
            ? !!get(row, "closedAt")
            : !get(row, "closedAt")))
      );
    return (
      eq(row, "status") &&
      eq(row, "seq", "sequenceTaskId") &&
      eq(row, "setFilter", "setId") &&
      (!f.pendingOnly || !!get(row, "pending")) &&
      (!f.lateOnly || !!get(row, "late"))
    );
  });
}
export function applyView<T>(
  list: ViewList,
  rows: readonly T[],
  raw: unknown,
  get?: ValueGetter<T>
) {
  const config = normalizeView(list, raw);
  return groupRows(
    sortRows(filterRows(list, rows, config.filters, get), config.sort, get),
    config.groupBy,
    get
  );
}
export function viewFingerprint(list: ViewList, raw: unknown): string {
  const c = normalizeView(list, raw);
  return JSON.stringify({
    ...c,
    filters: Object.fromEntries(
      Object.entries(c.filters).sort(([a], [b]) => a.localeCompare(b))
    ),
  });
}
