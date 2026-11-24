import { z } from "zod";
import { DASHBOARD_WIDGET_CAP } from "./reports";

export const BUILTIN_WIDGETS = {
  tons: {
    label: "Tons erected vs plan",
    description: "Approved erection progress against the current plan.",
    financial: false,
  },
  deliveries: {
    label: "Late / at-risk deliveries",
    description: "Loads requiring coordination with fabricators.",
    financial: false,
  },
  rfiAging: {
    label: "Open RFIs by age",
    description: "Open questions grouped by age in days.",
    financial: false,
  },
  changeOrders: {
    label: "Change orders: pending vs approved",
    description: "Financially authorized jobs only.",
    financial: true,
  },
  delayNotices: {
    label: "Delay notice deadlines",
    description: "Open notices due within seven days or overdue.",
    financial: false,
  },
  backcharges: {
    label: "Backcharges outstanding",
    description: "Outstanding exposure and recovered amounts.",
    financial: true,
  },
  crewHours: {
    label: "Crew hours this week",
    description: "Hours by job; selected dates override the current week.",
    financial: false,
  },
  milestones: {
    label: "Milestones next 30 days",
    description:
      "Upcoming incomplete milestones; selected dates override the horizon.",
    financial: false,
  },
  delayedTasks: {
    label: "Delayed tasks",
    description: "Delayed, at-risk and blocked work.",
    financial: false,
  },
  approvals: {
    label: "My approvals",
    description: "Time, expense and daily-report items you can approve.",
    financial: false,
  },
  drawings: {
    label: "Drawings awaiting review",
    description: "Sheets in review (REV) and returned for revision (RR).",
    financial: false,
  },
} as const;
export type BuiltinKey = keyof typeof BUILTIN_WIDGETS;
export const BUILTIN_KEYS = Object.keys(BUILTIN_WIDGETS) as [
  BuiltinKey,
  ...BuiltinKey[],
];
export const KPI_MEASURES = {
  tonsThisWeek: { label: "Tons erected this week", unit: "tons" },
  openRfis: { label: "Open RFIs", unit: "number" },
  lateLoads: { label: "Late loads", unit: "number" },
  pendingCo: { label: "Pending change orders", unit: "money" },
  outstandingBackcharges: { label: "Backcharges outstanding", unit: "money" },
  crewHours: { label: "Crew hours this week", unit: "hours" },
  myApprovals: { label: "My approvals", unit: "number" },
  drawingsReview: { label: "Drawings awaiting review", unit: "number" },
} as const;
export type MeasureKey = keyof typeof KPI_MEASURES;
export const MEASURE_KEYS = Object.keys(KPI_MEASURES) as [
  MeasureKey,
  ...MeasureKey[],
];
export const WIDGET_SIZES = {
  sm: "S · 3 columns",
  md: "M · 6 columns",
  lg: "L · 9 columns",
  full: "Full · 12 columns",
} as const;
export const NOTE_MAX_LENGTH = 4000;
const id = z.number().int().positive();
const base = {
  id: z.string().min(1).max(80).optional(),
  size: z.enum(["sm", "md", "lg", "full"]),
  title: z.string().trim().max(120).optional(),
};
export const kpiConfigSchema = z
  .object({
    measure: z.enum(MEASURE_KEYS).optional(),
    reportId: id.optional(),
    target: z.number().finite().optional(),
    higherIsBetter: z.boolean().default(true),
    amberPct: z.number().min(0).max(100).default(10),
  })
  .refine(v => !!v.measure !== !!v.reportId, "Choose exactly one KPI source");
export const dashboardWidgetSchema = z.union([
  z.object({
    ...base,
    type: z.literal("report").optional(),
    reportId: id,
    config: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("builtin"),
    config: z.object({ key: z.enum(BUILTIN_KEYS) }),
  }),
  z.object({ ...base, type: z.literal("kpi"), config: kpiConfigSchema }),
  z.object({
    ...base,
    type: z.literal("note"),
    config: z.object({ text: z.string().max(NOTE_MAX_LENGTH) }),
  }),
]);
export const dashboardWidgetsSchema = z
  .array(dashboardWidgetSchema)
  .max(
    DASHBOARD_WIDGET_CAP,
    `A dashboard holds up to ${DASHBOARD_WIDGET_CAP} widgets`
  )
  .superRefine((widgets, ctx) => {
    const seen = new Set<string>();
    widgets.forEach((w, i) => {
      if (!w.id) return;
      if (seen.has(w.id))
        ctx.addIssue({
          code: "custom",
          path: [i, "id"],
          message: "Widget IDs must be unique",
        });
      seen.add(w.id);
    });
  });
export type WidgetInput = z.infer<typeof dashboardWidgetSchema>;
export const RANGE_PRESETS = {
  all: "All dates",
  thisWeek: "This week",
  lastWeek: "Last week",
  thisMonth: "This month",
  last30: "Last 30 days",
  next30: "Next 30 days",
  custom: "Custom dates",
} as const;
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine(
    v =>
      Number.isFinite(Date.parse(v + "T00:00:00Z")) &&
      new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v,
    "Invalid calendar date"
  );
export const dashboardFiltersSchema = z.object({
  projectIds: z.array(id).max(500).optional(),
  workspaceId: id.optional(),
  range: z
    .object({
      preset: z
        .enum(
          Object.keys(RANGE_PRESETS) as [
            keyof typeof RANGE_PRESETS,
            ...(keyof typeof RANGE_PRESETS)[],
          ]
        )
        .optional(),
      from: date.optional(),
      to: date.optional(),
    })
    .refine(
      r => !r.from || !r.to || r.from <= r.to,
      "The end date must be on or after the start date"
    )
    .refine(
      r => r.preset !== "custom" || (!!r.from && !!r.to),
      "Choose a start and end date"
    )
    .optional(),
});
export type DashboardFiltersInput = z.infer<typeof dashboardFiltersSchema>;
export const addDays = (day: string, days: number) => {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const mondayOf = (day: string) =>
  addDays(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7));
export function resolveDashboardRange(
  range: DashboardFiltersInput["range"],
  today: string
): { from?: string; to?: string } {
  switch (range?.preset) {
    case "thisWeek":
      return { from: mondayOf(today), to: addDays(mondayOf(today), 6) };
    case "lastWeek":
      return {
        from: addDays(mondayOf(today), -7),
        to: addDays(mondayOf(today), -1),
      };
    case "thisMonth": {
      const from = today.slice(0, 7) + "-01";
      const next = new Date(from + "T00:00:00Z");
      next.setUTCMonth(next.getUTCMonth() + 1);
      return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
    }
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "next30":
      return { from: today, to: addDays(today, 30) };
    case "all":
      return {};
    default:
      return { from: range?.from, to: range?.to };
  }
}
/** Explicit [] means no jobs. Undefined means all visible jobs, never all DB jobs. */
export function intersectDashboardProjects(
  visible: readonly number[],
  requested?: readonly number[],
  workspaceId?: number,
  projectWorkspace: ReadonlyMap<number, number | null> = new Map()
): number[] {
  const wanted = requested === undefined ? null : new Set(requested);
  return [...new Set(visible)].filter(
    pid =>
      (!wanted || wanted.has(pid)) &&
      (workspaceId === undefined || projectWorkspace.get(pid) === workspaceId)
  );
}
export function inDashboardRange(
  day: string | null | undefined,
  range: { from?: string; to?: string }
): boolean {
  if (!range.from && !range.to) return true;
  return (
    !!day &&
    (!range.from || day >= range.from) &&
    (!range.to || day <= range.to)
  );
}
export type KpiStatus = "green" | "amber" | "red" | "neutral";
export const KPI_STATUS_LABELS = {
  green: "On target",
  amber: "Near target",
  red: "Off target",
  neutral: "No target",
} as const;
export function kpiStatus(
  value: number | null,
  target?: number,
  higherIsBetter = true,
  amberPct = 10
): KpiStatus {
  if (
    value === null ||
    !Number.isFinite(value) ||
    target === undefined ||
    !Number.isFinite(target)
  )
    return "neutral";
  const gap = higherIsBetter ? target - value : value - target;
  if (gap <= 0) return "green";
  const band = (Math.abs(target) * Math.max(0, Math.min(100, amberPct))) / 100;
  return gap <= band + Number.EPSILON * Math.max(1, Math.abs(target))
    ? "amber"
    : "red";
}
export function rfiAgeBucket(ageDays: number): number {
  return ageDays <= 7 ? 0 : ageDays <= 14 ? 1 : ageDays <= 30 ? 2 : 3;
}
export function agingBuckets(openDays: readonly string[], today: string) {
  const buckets = ["0–7 days", "8–14 days", "15–30 days", "31+ days"].map(
    label => ({ label, value: 0 })
  );
  for (const day of openDays) {
    const age = Math.max(
      0,
      Math.floor(
        (Date.parse(today + "T00:00:00Z") - Date.parse(day + "T00:00:00Z")) /
          86_400_000
      )
    );
    if (Number.isFinite(age)) buckets[rfiAgeBucket(age)].value++;
  }
  return buckets;
}
export function dashboardVisible(
  board: { ownerId: number; isShared: boolean; shareRoleIds?: number[] | null },
  userId: number,
  isAdmin: boolean,
  effectiveRoles: readonly number[]
): boolean {
  return (
    isAdmin ||
    board.ownerId === userId ||
    (board.isShared &&
      (!board.shareRoleIds?.length ||
        board.shareRoleIds.some(r => effectiveRoles.includes(r))))
  );
}
export type WidgetUnit =
  | "number"
  | "money"
  | "tons"
  | "hours"
  | "date"
  | "datetime"
  | "percent"
  | "text";
export type WidgetData =
  | {
      kind: "kpi";
      value: number | null;
      unit: WidgetUnit;
      target?: number;
      status: KpiStatus;
    }
  | {
      kind: "series";
      series: { label: string; value: number }[];
      unit: WidgetUnit;
    }
  | {
      kind: "tons";
      points: { week: string; planned: number; erected: number | null }[];
    }
  | {
      kind: "table";
      columns: { key: string; label: string; unit?: WidgetUnit }[];
      rows: Record<string, unknown>[];
      total: number;
    };
