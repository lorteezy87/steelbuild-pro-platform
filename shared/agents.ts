/**
 * Project agents: rule checks that watch one part of every active job and raise what they find. A finding is a
 * risk (watched, nothing to approve) or a proposal (an action that runs only after someone approves it). Actions stay
 * inside the app: notifications to the people on the job. Nothing is sent to a GC, fabricator or anyone outside.
 */

export const AGENTS = {
  schedule: {
    name: "Schedule",
    blurb:
      "Tasks past finish, jobs forecast past deadline, sequences about to start with gates open, a late predecessor or nobody assigned.",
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
  chain: {
    name: "Linked risks",
    blurb:
      "One sequence end to end: sheets not released hold the loads, and late loads idle the crew booked for the start.",
    live: true,
  },
  equipment: {
    name: "Equipment",
    blurb:
      "Cranes and other equipment on a task with no booking for its dates, and one piece booked twice.",
    live: true,
  },
  safety: {
    name: "Safety",
    blurb:
      "Certifications expired or about to expire on crew rostered to a job.",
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

/** Why someone set a proposal aside. One tap on dismiss; the rule's statistics count them. */
export const DISMISS_REASONS = {
  handled: "Already handled",
  not_applicable: "Does not apply to this job",
  too_tight: "Flagged too early or too often",
  wrong_person: "Not mine to decide",
  other: "Other",
} as const;
export type DismissReason = keyof typeof DISMISS_REASONS;
export const DISMISS_REASON_KEYS = Object.keys(
  DISMISS_REASONS
) as DismissReason[];

/** A dismissed proposal can be put back for this long. */
export const REOPEN_MINUTES = 10;

/** The longest a card can be snoozed. */
export const SNOOZE_MAX_DAYS = 30;

/** The snooze choices on a card, from the company's today. Next Monday is always at least a day away. */
export function snoozeChoices(
  today: string
): { label: string; until: string }[] {
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const toMonday = (8 - wd) % 7 || 7;
  return [
    { label: "Tomorrow", until: addDays(today, 1) },
    { label: "In 3 days", until: addDays(today, 3) },
    { label: "Next Monday", until: addDays(today, toMonday) },
  ];
}

/** Snoozed means hidden today: the day it comes back is the day in `snoozedUntil`. */
export const isSnoozed = (i: { snoozedUntil: string | null }, today: string) =>
  i.snoozedUntil != null && i.snoozedUntil > today;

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
  /** Schedule tasks this finding holds up: their float and critical flag rank it. */
  taskIds?: number[];
  /** Who has to act: a user in the app, or a party such as the fabricator or the EOR. Defaults to the job's PM. */
  owner?: { userId?: number | null; name: string } | null;
  /** Dollars directly at stake (a pay app not billed, a change order not priced). Overrides days x cost per day. */
  dollars?: number | null;
  /** Days of slip this finding stands for if nothing is done. Dollars at risk = days x the job's cost per day. */
  delayDays?: number | null;
  /** Linked risks only: each link in the chain and whether it holds. */
  links?: ChainLink[] | null;
};

export type ChainStage = "drawings" | "fab" | "crew";
export type ChainLink = { stage: ChainStage; ok: boolean; text: string };
export const CHAIN_STAGES: Record<ChainStage, string> = {
  drawings: "Drawings",
  fab: "Fabrication and loads",
  crew: "Crew",
};

/** A finding once the agents have ranked it: what the queue stores and sorts by. */
export type ScoredFinding = AgentFinding & {
  score: number;
  scoreWhy: string;
  floatDays: number | null;
  critical: boolean;
  ownerUserId: number | null;
  ownerName: string | null;
  costPerDay: number | null;
  dollarsAtRisk: number | null;
  chainKey: string | null;
};

const SEVERITY_POINTS: Record<AgentSeverity, number> = {
  high: 60,
  medium: 35,
  low: 10,
};

const fmtFloat = (d: number) =>
  `${Math.round(d)} ${Math.round(d) === 1 ? "day" : "days"}`;

/** Whole dollars, "$12,400". */
export const fmtMoney = (n: number) =>
  `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Ranks a finding out of 100: severity first, then how little float the work it holds up has, then the money at
 * stake. Float counts more than dollars: a critical-path item with no float slips the job, a big number with float
 * can wait a day. Returns the points and the reasons in words, for the "Why?".
 */
export function scoreFinding(f: {
  severity: AgentSeverity;
  floatDays: number | null;
  critical: boolean;
  dollarsAtRisk: number | null;
}): { score: number; reasons: string[] } {
  let score = SEVERITY_POINTS[f.severity];
  const reasons: string[] = [`${f.severity} severity`];
  if (f.critical || (f.floatDays != null && f.floatDays <= 0)) {
    score += 25;
    reasons.push(
      f.critical ? "on the critical path" : "no float on the work it holds"
    );
  } else if (f.floatDays != null && f.floatDays <= 5) {
    score += 15;
    reasons.push(`${fmtFloat(f.floatDays)} of float`);
  } else if (f.floatDays != null && f.floatDays <= 10) {
    score += 5;
    reasons.push(`${fmtFloat(f.floatDays)} of float`);
  }
  if (f.dollarsAtRisk != null && f.dollarsAtRisk > 0) {
    score += Math.min(15, Math.round(3 * Math.log10(1 + f.dollarsAtRisk)));
    reasons.push(`${fmtMoney(f.dollarsAtRisk)} at risk`);
  }
  return { score: Math.min(100, score), reasons };
}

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
  score: number;
  scoreWhy: string | null;
  floatDays: number | null;
  ownerName: string | null;
  /** Null when unknown, and for people without the job's financials. */
  costPerDay: number | null;
  dollarsAtRisk: number | null;
  chainKey: string | null;
  links: ChainLink[] | null;
  /** The day a snoozed card comes back. Null when it was never snoozed; in the past once it is back. */
  snoozedUntil: string | null;
  /** Who it was handed to, when someone handed it off. */
  assignedUserId: number | null;
  assignedName: string | null;
  /** True when it was handed to the person looking at it. */
  assignedToMe: boolean;
  decisionReason: DismissReason | null;
  decisionNote: string | null;
  /** True while a dismissal can still be undone by this person. */
  canReopen: boolean;
};

/**
 * Splits what a person can see into the queues every agents screen shows. A proposal is "theirs" when they can
 * decide it and nobody else was handed it; one handed to someone else is something they watch. Snoozed cards leave
 * both queues until their day, and still count against the job's health.
 */
export function queues<
  T extends Pick<
    AgentItemView,
    | "status"
    | "snoozedUntil"
    | "actionLabel"
    | "canDecide"
    | "assignedUserId"
    | "assignedToMe"
  >,
>(items: T[], today: string) {
  const open = items.filter(i => i.status === "open" || i.status === "failed");
  const awake = open.filter(i => !isSnoozed(i, today));
  const mine = (i: T) =>
    !!i.actionLabel &&
    i.canDecide &&
    (i.assignedUserId == null || i.assignedToMe);
  return {
    open,
    needsYou: awake.filter(mine),
    risks: awake.filter(i => !mine(i)),
    snoozed: open.filter(i => isSnoozed(i, today)),
  };
}

const SEVERITY_RANK: Record<AgentSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/** Highest score first, then need-by date (soonest first, undated last), severity and age. */
export function sortItems<
  T extends Pick<
    AgentItemView,
    "needBy" | "severity" | "firstSeenAt" | "id" | "score"
  >,
>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      b.score - a.score ||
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

/** True when `to` is a more serious severity than `from`. */
export const severityRose = (from: AgentSeverity, to: AgentSeverity) =>
  SEVERITY_RANK[to] < SEVERITY_RANK[from];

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
