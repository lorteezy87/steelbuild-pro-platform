import { deliveryRisk, type DeliveryRisk } from "./delivery";
import { SHEET_STATUSES } from "./drawings";

export type LookaheadWindow = { from: string; to: string };
export type WeekStart = "mon" | "sun";
export function validLookaheadDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
  );
}
export function shiftLookaheadDay(day: string, days: number): string {
  if (!validLookaheadDay(day)) throw new Error("Use a valid YYYY-MM-DD date");
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
/** Three inclusive calendar weeks, anchored to the user's week-start preference. */
export function lookaheadWindow(
  day: string,
  weekStart: WeekStart = "mon"
): LookaheadWindow {
  if (!validLookaheadDay(day)) throw new Error("Use a valid YYYY-MM-DD date");
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const from = shiftLookaheadDay(
    day,
    -((weekday - (weekStart === "sun" ? 0 : 1) + 7) % 7)
  );
  return { from, to: shiftLookaheadDay(from, 20) };
}
export type LookaheadTaskLike = {
  id: number;
  projectId: number;
  parentId: number | null;
  kind: string;
  startDate: string | null;
  finishDate: string | null;
  status: string;
  percentComplete: number;
};
export function activeInWindow(
  task: Pick<
    LookaheadTaskLike,
    "startDate" | "finishDate" | "status" | "percentComplete"
  >,
  window: LookaheadWindow
): boolean {
  return (
    task.status !== "done" &&
    task.status !== "complete" &&
    task.percentComplete < 100 &&
    !!task.startDate &&
    !!task.finishDate &&
    task.startDate <= window.to &&
    task.finishDate >= window.from
  );
}
export function dateInWindow(
  date: string | null | undefined,
  window: LookaheadWindow
): boolean {
  return !!date && date >= window.from && date <= window.to;
}
export type DayColumn = {
  date: string;
  weekday: number;
  week: number;
  isWorking: boolean;
};
/** Keep all 21 dates so differing job calendars and holiday delivery dates remain aligned. */
export function dayColumns(
  window: LookaheadWindow,
  isWorking: (day: string) => boolean = day => {
    const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
    return wd > 0 && wd < 6;
  }
): DayColumn[] {
  const out: DayColumn[] = [];
  for (
    let date = window.from;
    date <= window.to;
    date = shiftLookaheadDay(date, 1)
  ) {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    out.push({
      date,
      weekday,
      week: Math.floor(out.length / 7),
      isWorking: isWorking(date),
    });
  }
  return out;
}
export function barOnDay(
  task: Pick<LookaheadTaskLike, "startDate" | "finishDate">,
  column: DayColumn
): boolean {
  return (
    column.isWorking &&
    !!task.startDate &&
    !!task.finishDate &&
    task.startDate <= column.date &&
    task.finishDate >= column.date
  );
}
/** Ancestors and descendants are related; siblings are not unless a hold targets their sequence. Cycle safe. */
export function relatedTaskIds(
  task: LookaheadTaskLike,
  all: LookaheadTaskLike[]
): Set<number> {
  const byId = new Map(
    all.filter(t => t.projectId === task.projectId).map(t => [t.id, t])
  );
  const out = new Set([task.id]);
  let parent = task.parentId;
  while (parent != null && !out.has(parent) && byId.has(parent)) {
    out.add(parent);
    parent = byId.get(parent)!.parentId;
  }
  const descendants = new Set([task.id]);
  const children = new Map<number, number[]>();
  for (const t of byId.values())
    if (t.parentId != null)
      children.set(t.parentId, [...(children.get(t.parentId) ?? []), t.id]);
  const queue = [task.id];
  for (let i = 0; i < queue.length; i++)
    for (const id of children.get(queue[i]) ?? []) {
      if (!descendants.has(id)) {
        descendants.add(id);
        queue.push(id);
        out.add(id);
      }
    }
  return out;
}
export type RfiHoldSource = {
  id: number;
  projectId: number | null;
  linkedTaskId: number | null;
  label: string;
  title: string;
  appKey: string;
  closed: boolean;
};
export type DrawingHoldSource = {
  id: number;
  projectId: number;
  sequenceTaskId: number | null;
  sheetNumber: string;
  status: string;
  holdReason: string | null;
};
export type LoadHoldSource = {
  id: number;
  projectId: number;
  sequenceTaskId: number | null;
  loadNumber: string;
  needDate: string | null;
  promisedDate: string | null;
  receivedDate: string | null;
  status: string;
};
export type LookaheadHold = {
  kind: "rfi" | "drawing" | "load";
  sourceId: number;
  reason: string;
  href: string;
  scope: "linked" | "job";
};
export const HOLD_LABELS = {
  rfi: "Open RFI",
  drawing: "Drawing not released",
  load: "Late / at-risk load",
} as const;
export function detectHolds(
  task: LookaheadTaskLike,
  related: Set<number>,
  sources: {
    rfis: RfiHoldSource[];
    drawings: DrawingHoldSource[];
    loads: LoadHoldSource[];
  },
  today: string
): LookaheadHold[] {
  const holds: LookaheadHold[] = [];
  const matches = (projectId: number | null, taskId: number | null) =>
    projectId === task.projectId && (taskId == null || related.has(taskId));
  for (const r of sources.rfis)
    if (!r.closed && matches(r.projectId, r.linkedTaskId))
      holds.push({
        kind: "rfi",
        sourceId: r.id,
        reason: `${r.label}: ${r.title}`,
        href: `/jobs/${task.projectId}/logs/${r.appKey}/${r.id}`,
        scope: r.linkedTaskId == null ? "job" : "linked",
      });
  for (const s of sources.drawings)
    if (s.status !== "REL" && matches(s.projectId, s.sequenceTaskId))
      holds.push({
        kind: "drawing",
        sourceId: s.id,
        reason: `${s.sheetNumber}: ${SHEET_STATUSES[s.status as keyof typeof SHEET_STATUSES] ?? s.status}${s.holdReason ? ` — ${s.holdReason}` : ""}`,
        href: `/jobs/${task.projectId}/drawings?sheet=${s.id}`,
        scope: s.sequenceTaskId == null ? "job" : "linked",
      });
  for (const d of sources.loads) {
    // Only loads explicitly feeding related work are holds; unassigned loads remain job delivery markers.
    if (d.sequenceTaskId == null || !matches(d.projectId, d.sequenceTaskId))
      continue;
    const risk = deliveryRisk(d, today);
    if (risk === "late" || risk === "at_risk")
      holds.push({
        kind: "load",
        sourceId: d.id,
        reason: `Load ${d.loadNumber}: ${risk === "late" ? "late" : "at risk"}${d.status === "received_short" || d.status === "damaged" ? ` (${d.status.replace(/_/g, " ")})` : ""}`,
        href: `/jobs/${task.projectId}/deliveries/${d.id}`,
        scope: "linked",
      });
  }
  return holds;
}
export type LookaheadDelivery = LoadHoldSource & {
  risk: DeliveryRisk;
  href: string;
};
export type LookaheadRow = LookaheadTaskLike & {
  name: string;
  wbs: string | null;
  assignees: { id: number | null; name: string }[];
  holds: LookaheadHold[];
  deliveries: LookaheadDelivery[];
  href: string;
};
export type LookaheadJob = {
  id: number;
  name: string;
  code: string | null;
  columns: DayColumn[];
  rows: LookaheadRow[];
  deliveries: LookaheadDelivery[];
};
export type LookaheadResult = {
  window: LookaheadWindow;
  today: string;
  jobs: LookaheadJob[];
  availableJobs: { id: number; name: string; code: string | null }[];
  people: { id: number; name: string }[];
  foreman: number | null;
  filterExplanation: string;
};
