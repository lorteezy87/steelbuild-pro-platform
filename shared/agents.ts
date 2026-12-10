/**
 * Project agents: rule checks that watch one part of every active job and raise what they find. A finding is a
 * risk (watched, nothing to approve) or a proposal (an action that runs only after someone approves it). Actions stay
 * inside the app: notifications to the people on the job. Nothing is sent to a GC, fabricator or anyone outside.
 */

export const AGENTS = {
  schedule: {
    name: "Schedule",
    blurb:
      "Tasks past finish, jobs forecast past deadline, sequences about to start with gates open.",
    live: true,
  },
  crew: {
    name: "Crew & manpower",
    blurb:
      "Missing daily reports, rostered crew with no hours, time not submitted or approved, short crews.",
    live: true,
  },
  delivery: {
    name: "Deliveries",
    blurb:
      "Loads with no promise date, promised after need, shipped not received, short or damaged loads.",
    live: true,
  },
  drawings: {
    name: "Drawings",
    blurb:
      "Revisions not reviewed, review findings with no RFI, sequences with no erection sheets.",
    live: true,
  },
  financial: {
    name: "Financial",
    blurb:
      "Cost over budget, production not billed, pay applications not submitted.",
    live: true,
  },
  logs: {
    name: "RFIs & submittals",
    blurb:
      "Items past due or at risk on the response clock, open RFIs holding a sequence.",
    live: true,
  },
} as const;
export type AgentKey = keyof typeof AGENTS;
export const AGENT_KEYS = Object.keys(AGENTS) as AgentKey[];

export type AgentSeverity = "high" | "medium" | "low";
export type AgentItemStatus =
  | "open"
  | "done"
  | "dismissed"
  | "resolved"
  | "failed";

/** What approving a proposal does. Every type here is handled in server/services/agents/actions.ts. */
export type AgentAction =
  | {
      type: "notify";
      /** Who gets the in-app notification (and push or email, per their own notification settings). */
      userIds: number[];
      title: string;
      body: string;
      link: string | null;
      /** Shown on the approve button, e.g. "Remind 3 people". */
      label: string;
    }
  | {
      /** Opens a log item (delivery issue, backcharge…) in its first state, as the approver. Nothing is sent. */
      type: "create_log";
      appKey: string;
      projectId: number;
      title: string;
      description: string;
      linkedDeliveryId: number | null;
      customFields: Record<string, unknown>;
      label: string;
    }
  | {
      /** Drafts RFIs from a drawing review's findings (the drawing review's own "Draft RFIs"). Drafts only. */
      type: "draft_rfis";
      reviewId: number;
      findingIds: number[];
      label: string;
    };

/** A finding as an agent's check returns it, before it is stored. */
export type AgentFinding = {
  rule: string;
  /** Stable for the same thing on the next run: a task id, a user and week, etc. */
  subject: string;
  projectId: number | null;
  severity: AgentSeverity;
  title: string;
  detail?: string | null;
  why: string;
  link?: string | null;
  needBy?: string | null;
  action?: AgentAction | null;
  viewPriv?: string;
  decidePriv?: string;
  financial?: boolean;
};

export const dedupeKey = (
  agent: AgentKey,
  f: Pick<AgentFinding, "rule" | "subject">
) => `${agent}:${f.rule}:${f.subject}`.slice(0, 160);

/** One row as the agents screens show it. */
export type AgentItemView = {
  id: number;
  agent: AgentKey;
  rule: string;
  projectId: number | null;
  projectCode: string | null;
  projectName: string | null;
  severity: AgentSeverity;
  title: string;
  detail: string | null;
  why: string;
  link: string | null;
  needBy: string | null;
  actionLabel: string | null;
  status: AgentItemStatus;
  canDecide: boolean;
  firstSeenAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  result: string | null;
};

const SEVERITY_RANK: Record<AgentSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/** Proposals by need-by date (soonest first, undated last), then severity, then age. */
export function sortItems<
  T extends Pick<AgentItemView, "needBy" | "severity" | "firstSeenAt" | "id">,
>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (a.needBy ?? "9999-12-31").localeCompare(b.needBy ?? "9999-12-31") ||
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      a.firstSeenAt.localeCompare(b.firstSeenAt) ||
      a.id - b.id
  );
}

export type JobHealth = "at_risk" | "watch" | "healthy";
/** A job with any high finding open is at risk; any other open finding puts it on watch. */
export function jobHealth(
  jobIds: number[],
  open: { projectId: number | null; severity: AgentSeverity }[]
): Record<JobHealth, number> {
  const worst = new Map<number, JobHealth>();
  for (const i of open) {
    if (i.projectId == null) continue;
    const h: JobHealth = i.severity === "high" ? "at_risk" : "watch";
    if (worst.get(i.projectId) !== "at_risk") worst.set(i.projectId, h);
  }
  const out: Record<JobHealth, number> = { at_risk: 0, watch: 0, healthy: 0 };
  for (const id of jobIds) out[worst.get(id) ?? "healthy"]++;
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** The home screen's opening line. */
export function summaryLine(s: {
  carriedOut: number;
  needsYou: number;
  risks: number;
}): string {
  const parts: string[] = [];
  parts.push(
    s.carriedOut
      ? `In the last day the agents carried out ${plural(s.carriedOut, "thing")} you approved.`
      : "Nothing approved was carried out in the last day."
  );
  parts.push(
    s.needsYou
      ? `${plural(s.needsYou, "proposal")} ${s.needsYou === 1 ? "needs" : "need"} your decision.`
      : "Nothing needs your decision."
  );
  parts.push(
    s.risks
      ? `They are watching ${plural(s.risks, "risk")}.`
      : "No risks are open."
  );
  return parts.join(" ");
}

/** Working days Monday to Friday between two YYYY-MM-DD days, `from` excluded and `to` included. */
export function weekdaysBetween(from: string, to: string): number {
  let n = 0;
  const end = Date.parse(`${to}T00:00:00Z`);
  for (
    let t = Date.parse(`${from}T00:00:00Z`) + 86_400_000;
    t <= end;
    t += 86_400_000
  ) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** The last Monday-to-Friday day before `today`. */
export function previousWeekday(today: string): string {
  let t = Date.parse(`${today}T00:00:00Z`) - 86_400_000;
  while ([0, 6].includes(new Date(t).getUTCDay())) t -= 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
/** A YYYY-MM-DD day as people say it on site: "Dec 9". */
export function fmtDay(day: string | null | undefined): string {
  if (!day) return "";
  const [, m, d] = day.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}
