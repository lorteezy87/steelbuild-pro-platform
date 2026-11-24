import { READINESS_KINDS, type ResolvedRecord } from "./readiness";

/**
 * Plain-language reasons for a task's dates, read from what the scheduler recorded as the driver of each start.
 * Walks the driving chain back (predecessor to predecessor) until it reaches a root cause: a readiness gate,
 * a constraint, typed-in dates, work already started, or the job start.
 */
export type WhyTask = {
  id: number;
  name: string;
  wbs: string | null;
  isSummary: boolean;
  kind: string;
  startDate: string | null;
  finishDate: string | null;
  durationDays: number;
  percentComplete: number;
  actualStart: string | null;
  driver: string | null;
  constraintType: string;
  constraintDate: string | null;
  totalFloat?: number | null;
  isCritical?: boolean;
};
export type WhyStep = {
  text: string;
  taskId?: number;
  recordId?: number;
  root?: boolean;
};
export type Why = {
  /** One line for a status bar or tooltip. */ short: string;
  steps: WhyStep[];
  /** Days the finish is later (+) or earlier (-) than the baseline; null without a baseline. */ slip:
    | number
    | null;
  level: "none" | "info" | "late";
};
export type WhyContext = {
  tasks: Map<number, WhyTask>;
  records: Map<number, ResolvedRecord>;
  baseline: Map<
    number,
    { startDate: string | null; finishDate: string | null }
  >;
  /** Work days from a to b (b later = positive). */
  workDays: (a: string, b: string) => number;
  fmt: (day: string) => string;
};
const CONSTRAINT: Record<string, string> = {
  snet: "Start-No-Earlier-Than",
  mso: "Must-Start-On",
  mfo: "Must-Finish-On",
};
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}d`;

function slipOf(t: WhyTask, c: WhyContext): number | null {
  const b = c.baseline.get(t.id);
  return b?.finishDate && t.finishDate
    ? c.workDays(b.finishDate, t.finishDate)
    : null;
}
function gateText(rec: ResolvedRecord, c: WhyContext): string {
  const kind = READINESS_KINDS[rec.kind];
  const state = kind.states[rec.status];
  return `waiting on ${kind.noun}: ${rec.ref} (${state}${rec.forecastDate ? `, forecast ${c.fmt(rec.forecastDate)}` : ", no forecast date"})`;
}

export function explainTask(id: number, c: WhyContext): Why {
  const t = c.tasks.get(id);
  if (!t || t.isSummary)
    return { short: "", steps: [], slip: null, level: "none" };
  const slip = slipOf(t, c);
  const steps: WhyStep[] = [];
  if (t.percentComplete >= 100)
    return {
      short: `Complete${t.finishDate ? `, finished ${c.fmt(t.finishDate)}` : ""}.`,
      steps,
      slip,
      level: "none",
    };
  if (t.driver === "tbd")
    return {
      short:
        "Dates are TBD, so this task is left out of the schedule: it has no bar, holds nothing after it and is not counted in the job finish. Type a date in Start to schedule it, or clear the cell to let its links place it.",
      steps,
      slip: null,
      level: "info",
    };
  if (!t.driver)
    return {
      short: "Not calculated yet for this task. Press Reforecast.",
      steps,
      slip,
      level: "info",
    };

  let current: WhyTask | undefined = t;
  const seen = new Set<number>();
  for (let guard = 0; current && guard < 8; guard++) {
    seen.add(current.id);
    const who = current === t ? "" : `${current.name} `;
    const [kind, a, b, lag] = (current.driver ?? "").split(":");
    if (kind === "pred") {
      const pred = c.tasks.get(Number(a));
      if (!pred || seen.has(pred.id)) break;
      const link =
        b !== "FS" || Number(lag)
          ? ` (${b}${Number(lag) ? signed(Number(lag)) : ""})`
          : "";
      const predSlip = slipOf(pred, c);
      const done = pred.percentComplete >= 100;
      steps.push({
        taskId: pred.id,
        text: `${current === t ? "follows" : `${current.name} follows`} ${pred.name}${link}, which ${done ? "finished" : pred.actualStart ? "is in progress and finishes" : "finishes"} ${pred.finishDate ? c.fmt(pred.finishDate) : "on an unknown date"}${predSlip != null && predSlip > 0 ? `, ${signed(predSlip)} vs baseline` : ""}`,
        root: done,
      });
      if (done) break;
      current = pred;
      continue;
    }
    if (kind === "gate") {
      const rec = c.records.get(Number(a));
      steps.push(
        rec
          ? { recordId: rec.id, text: `${who}${gateText(rec, c)}`, root: true }
          : {
              text: `${who}held by a readiness record that has since been removed`,
              root: true,
            }
      );
      break;
    }
    if (kind in CONSTRAINT) {
      steps.push({
        taskId: current.id,
        text: `${who}held by ${CONSTRAINT[kind]}${current.constraintDate ? ` ${c.fmt(current.constraintDate)}` : ""}`,
        root: true,
      });
      break;
    }
    if (kind === "manual") {
      steps.push({
        taskId: current.id,
        text: `${who}has typed-in dates (manual scheduling), so logic does not move it`,
        root: true,
      });
      break;
    }
    if (kind === "actual") {
      steps.push({
        taskId: current.id,
        text: `${who}${current === t ? "started" : "started"}${current.actualStart ? ` ${c.fmt(current.actualStart)}` : ""}; the rest runs from there`,
        root: true,
      });
      break;
    }
    steps.push({
      taskId: current.id,
      text: `${who}${current === t ? "nothing holds it" : "has nothing holding it"}: it starts at the job start`,
      root: true,
    });
    break;
  }

  const head: string[] = [];
  if (slip != null && slip !== 0)
    head.push(`Finish ${signed(slip)} vs baseline`);
  if (t.isCritical) head.push("critical");
  else if (t.totalFloat != null && t.totalFloat > 0)
    head.push(`${t.totalFloat}d float`);
  const chain = steps.map(s => s.text).join(" → ");
  const sentence = chain ? chain.charAt(0).toUpperCase() + chain.slice(1) : "";
  const lead = head.join(", ");
  return {
    short:
      [lead.charAt(0).toUpperCase() + lead.slice(1), sentence]
        .filter(Boolean)
        .join(". ") + ".",
    steps,
    slip,
    level: slip != null && slip > 0 ? "late" : "info",
  };
}

export type Moved = {
  id: number;
  name: string;
  days: number;
  from: string;
  to: string;
};
export type Impact = {
  moved: Moved[];
  finish: { from: string; to: string; days: number } | null;
  text: string;
};
/**
 * What changed between two schedules of the same job: tasks whose finish moved, and the job finish.
 * Tasks that are new or gone are not "moved". Summary rows are left out: they only repeat their children.
 */
export function scheduleImpact(
  before: Pick<WhyTask, "id" | "name" | "finishDate" | "isSummary">[],
  after: Pick<WhyTask, "id" | "name" | "finishDate" | "isSummary">[],
  workDays: (a: string, b: string) => number,
  fmt: (day: string) => string
): Impact | null {
  const prior = new Map(before.map(t => [t.id, t]));
  const moved: Moved[] = [];
  for (const t of after) {
    const old = prior.get(t.id);
    if (
      !old ||
      t.isSummary ||
      !old.finishDate ||
      !t.finishDate ||
      old.finishDate === t.finishDate
    )
      continue;
    moved.push({
      id: t.id,
      name: t.name,
      days: workDays(old.finishDate, t.finishDate),
      from: old.finishDate,
      to: t.finishDate,
    });
  }
  const last = (list: typeof before) =>
    list.reduce<string | null>(
      (m, t) =>
        !t.isSummary && t.finishDate && (m == null || t.finishDate > m)
          ? t.finishDate
          : m,
      null
    );
  const f0 = last(before),
    f1 = last(after);
  const finish =
    f0 && f1 && f0 !== f1 ? { from: f0, to: f1, days: workDays(f0, f1) } : null;
  if (!moved.length && !finish) return null;
  moved.sort(
    (a, b) =>
      Math.abs(b.days) - Math.abs(a.days) || a.name.localeCompare(b.name)
  );
  const names = moved
    .slice(0, 3)
    .map(m => `${m.name} ${signed(m.days)}`)
    .join(", ");
  const text = [
    moved.length
      ? `${moved.length} task${moved.length === 1 ? "" : "s"} moved: ${names}${moved.length > 3 ? `, and ${moved.length - 3} more` : ""}.`
      : "",
    finish
      ? `Job finish ${signed(finish.days)} (${fmt(finish.from)} → ${fmt(finish.to)}).`
      : moved.length
        ? "Job finish unchanged."
        : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { moved, finish, text };
}
