import { AGENTS, type AgentKey } from "./agents";

/**
 * Every rule the project agents run, and every threshold those rules read. One list for the Rules screen, the
 * engine and the tests: a rule a check raises that is not here fails `shared/agentRules.test.ts`.
 */
export const RULES: Record<AgentKey, Record<string, string>> = {
  schedule: {
    overdue: "Tasks past finish",
    deadline: "Forecast finish past the deadline",
    sequence: "Sequence about to start with gates or release items open",
    blocked: "Work about to start behind an unfinished predecessor",
    unassigned: "Sequence about to start with nobody assigned",
  },
  crew: {
    daily_report: "Daily report missing",
    no_hours: "Rostered crew with no hours",
    unsubmitted: "Time saved, not submitted",
    unapproved: "Time waiting for approval",
    short: "Crew short on the look-ahead",
  },
  delivery: {
    short: "Load received short or damaged, no issue logged",
    late: "Load late",
    in_transit: "Load shipped, not received",
    promised_late: "Load promised after its need date",
    no_promise: "Load with no promise date",
  },
  drawings: {
    approval: "Sheets in review too long",
    unreleased: "Sequence sheets not released",
    findings: "Review findings with no RFI",
    unreviewed: "New revision not reviewed",
  },
  financial: {
    over_budget: "Forecast over budget",
    pay_app_draft: "Pay application still a draft",
    pay_app: "No pay application for the month",
    change_orders: "Change orders open too long",
    unbilled: "Approved T&M time not invoiced",
  },
  logs: {
    overdue: "RFI or submittal past due",
    due_soon: "RFI or submittal due soon",
  },
  chain: {
    sequence: "Linked risk on a sequence",
  },
  equipment: {
    unbooked: "Equipment on a task with no booking for its dates",
    overlap: "One piece of equipment booked twice",
  },
  safety: {
    cert_expiring: "Certification expired or about to expire on rostered crew",
  },
};

export const ruleKey = (agent: string, rule: string) => `${agent}:${rule}`;
export const isRule = (agent: string, rule: string) =>
  agent in RULES && rule in RULES[agent as AgentKey];
export const ruleLabel = (agent: string, rule: string) =>
  isRule(agent, rule) ? RULES[agent as AgentKey][rule] : rule;

export type ThresholdDef = {
  agent: AgentKey | "ranking";
  label: string;
  unit: "days" | "day of month" | "dollars" | "percent";
  def: number;
  min: number;
  max: number;
};

/** The numbers the rules compare against. `def` is what every company starts with. */
export const THRESHOLDS = {
  SEQUENCE_WINDOW_DAYS: {
    agent: "schedule",
    label: "Check a sequence this many days before it starts",
    unit: "days",
    def: 7,
    min: 3,
    max: 30,
  },
  BLOCKED_WINDOW_DAYS: {
    agent: "schedule",
    label: "Check predecessors this many days before work starts",
    unit: "days",
    def: 7,
    min: 3,
    max: 21,
  },
  UNASSIGNED_WINDOW_DAYS: {
    agent: "schedule",
    label: "A sequence needs someone assigned this many days before it starts",
    unit: "days",
    def: 10,
    min: 3,
    max: 30,
  },
  FIELD_ACTIVE_DAYS: {
    agent: "crew",
    label: "A job is in the field if it had a daily report in the last",
    unit: "days",
    def: 14,
    min: 7,
    max: 30,
  },
  UNSUBMITTED_DAYS: {
    agent: "crew",
    label: "Flag saved time not submitted after",
    unit: "days",
    def: 3,
    min: 1,
    max: 14,
  },
  UNAPPROVED_DAYS: {
    agent: "crew",
    label: "Flag submitted time not approved after",
    unit: "days",
    def: 3,
    min: 1,
    max: 14,
  },
  SHORTAGE_DAYS: {
    agent: "crew",
    label: "Look for short crews this many working days ahead",
    unit: "days",
    def: 5,
    min: 3,
    max: 13,
  },
  PROMISE_WINDOW_DAYS: {
    agent: "delivery",
    label: "A load needs a promise date this many days before its need date",
    unit: "days",
    def: 7,
    min: 3,
    max: 30,
  },
  IN_TRANSIT_DAYS: {
    agent: "delivery",
    label: "Flag a load shipped and not received after",
    unit: "days",
    def: 3,
    min: 1,
    max: 14,
  },
  APPROVAL_DAYS: {
    agent: "drawings",
    label: "Flag sheets out for approval longer than",
    unit: "days",
    def: 10,
    min: 5,
    max: 30,
  },
  RELEASE_WINDOW_DAYS: {
    agent: "drawings",
    label: "Sheets should be released this many days before the sequence",
    unit: "days",
    def: 14,
    min: 7,
    max: 45,
  },
  PAY_APP_FROM_DAY: {
    agent: "financial",
    label: "Start asking for the month's pay application on the",
    unit: "day of month",
    def: 20,
    min: 1,
    max: 28,
  },
  PAY_APP_DUE_DAY: {
    agent: "financial",
    label: "The month's pay application is due on the",
    unit: "day of month",
    def: 25,
    min: 1,
    max: 28,
  },
  CO_OPEN_DAYS: {
    agent: "financial",
    label: "Flag change orders open longer than",
    unit: "days",
    def: 14,
    min: 7,
    max: 60,
  },
  CO_HIGH_DOLLARS: {
    agent: "financial",
    label: "Open change orders are high severity from",
    unit: "dollars",
    def: 25_000,
    min: 1_000,
    max: 1_000_000,
  },
  UNBILLED_DAYS: {
    agent: "financial",
    label: "Flag approved T&M time not invoiced after",
    unit: "days",
    def: 14,
    min: 7,
    max: 60,
  },
  UNBILLED_HIGH_DOLLARS: {
    agent: "financial",
    label: "Unbilled T&M time is high severity from",
    unit: "dollars",
    def: 10_000,
    min: 1_000,
    max: 1_000_000,
  },
  OVER_BUDGET_HIGH_PCT: {
    agent: "financial",
    label: "A forecast over budget is high severity above",
    unit: "percent",
    def: 5,
    min: 1,
    max: 25,
  },
  DUE_SOON_DAYS: {
    agent: "logs",
    label: "An RFI or submittal is due soon within",
    unit: "days",
    def: 2,
    min: 1,
    max: 10,
  },
  GATE_WINDOW_DAYS: {
    agent: "logs",
    label: "An open RFI holds a sequence starting within",
    unit: "days",
    def: 14,
    min: 7,
    max: 45,
  },
  CHAIN_WINDOW_DAYS: {
    agent: "chain",
    label: "Trace sequences starting within",
    unit: "days",
    def: 21,
    min: 14,
    max: 60,
  },
  CHAIN_PROMISE_DAYS: {
    agent: "chain",
    label: "A load with no promise date breaks the chain within",
    unit: "days",
    def: 7,
    min: 3,
    max: 30,
  },
  EQUIPMENT_WINDOW_DAYS: {
    agent: "equipment",
    label: "Equipment needs a booking this many days before its task starts",
    unit: "days",
    def: 14,
    min: 3,
    max: 45,
  },
  EQUIPMENT_OVERLAP_DAYS: {
    agent: "equipment",
    label: "Look for double bookings this many days ahead",
    unit: "days",
    def: 21,
    min: 7,
    max: 60,
  },
  CERT_WINDOW_DAYS: {
    agent: "safety",
    label: "Flag a certification this many days before it expires",
    unit: "days",
    def: 30,
    min: 7,
    max: 90,
  },
  COST_LOOKBACK_DAYS: {
    agent: "ranking",
    label: "Work out a job's cost per day from daily reports in the last",
    unit: "days",
    def: 30,
    min: 14,
    max: 90,
  },
} as const satisfies Record<string, ThresholdDef>;

export type ThresholdKey = keyof typeof THRESHOLDS;
export const THRESHOLD_KEYS = Object.keys(THRESHOLDS) as ThresholdKey[];
export type Thresholds = Record<ThresholdKey, number>;

export const DEFAULT_THRESHOLDS = Object.fromEntries(
  THRESHOLD_KEYS.map(k => [k, THRESHOLDS[k].def])
) as Thresholds;

/** Why a value cannot be saved for a threshold, or null when it can. */
export function thresholdError(
  key: ThresholdKey,
  value: number
): string | null {
  const d: ThresholdDef = THRESHOLDS[key];
  if (!Number.isInteger(value)) return "Enter a whole number.";
  if (value < d.min || value > d.max)
    return `Enter a number from ${d.min.toLocaleString("en-US")} to ${d.max.toLocaleString("en-US")}.`;
  return null;
}

/**
 * The thresholds in force: the defaults with the company's saved changes over them. A saved value that is no longer
 * valid (out of range, not a number, an unknown key) is ignored one by one, so old settings never break a run.
 */
export function resolveThresholds(saved: unknown): Thresholds {
  const out = { ...DEFAULT_THRESHOLDS };
  if (saved && typeof saved === "object" && !Array.isArray(saved))
    for (const k of THRESHOLD_KEYS) {
      const v = (saved as Record<string, unknown>)[k];
      if (typeof v === "number" && thresholdError(k, v) == null) out[k] = v;
    }
  // The pay application cannot be due before it is asked for.
  if (out.PAY_APP_DUE_DAY < out.PAY_APP_FROM_DAY)
    out.PAY_APP_DUE_DAY = out.PAY_APP_FROM_DAY;
  return out;
}

export type JobMute = {
  projectId: number;
  agent: string;
  /** Null mutes every rule of the agent on the job. */
  rule: string | null;
  /** The last day it is muted. Null until someone lifts it. */
  until: string | null;
};

/** True when a finding of this agent and rule on this job is muted today. */
export function isMuted(
  mutes: JobMute[],
  f: { projectId: number | null; agent: string; rule: string },
  today: string
) {
  return (
    f.projectId != null &&
    mutes.some(
      m =>
        m.projectId === f.projectId &&
        m.agent === f.agent &&
        (m.rule == null || m.rule === f.rule) &&
        (m.until == null || m.until >= today)
    )
  );
}

export const agentName = (agent: string) =>
  agent in AGENTS ? AGENTS[agent as AgentKey].name : agent;
