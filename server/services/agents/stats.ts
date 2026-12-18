import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { agentEvents } from "../../../drizzle/schema";
import {
  AGENTS,
  DISMISS_REASONS,
  type AgentKey,
  type DismissReason,
} from "../../../shared/agents";
import type { Db } from "../../db";

export type RuleStat = {
  agent: AgentKey;
  agentName: string;
  rule: string;
  raised: number;
  approved: number;
  dismissed: number;
  ignored: number;
  failed: number;
  resolved: number;
  /** Approved out of approved + dismissed + ignored: of the times someone had to choose, how often they acted. */
  actedRate: number | null;
  /** Median hours from raised to approved or dismissed. */
  medianHoursToDecide: number | null;
  hint: string | null;
  /** Dismissals by the reason given (shared/agents.ts DISMISS_REASONS). Dismissals with no reason are not here. */
  reasons: Partial<Record<DismissReason, number>>;
};

/** The fewest decisions before a rule gets a tuning hint. */
export const MIN_DECISIONS_FOR_HINT = 5;

type Counts = Omit<
  RuleStat,
  | "agent"
  | "agentName"
  | "rule"
  | "actedRate"
  | "medianHoursToDecide"
  | "hint"
  | "reasons"
>;

/**
 * What the reasons people gave say, when one reason accounts for most of the dismissals. Says more than the counts
 * alone, so it is shown ahead of `tuningHint`.
 */
export function reasonHint(
  reasons: Partial<Record<DismissReason, number>>,
  dismissed: number
): string | null {
  if (dismissed < MIN_DECISIONS_FOR_HINT) return null;
  const top = (Object.entries(reasons) as [DismissReason, number][]).sort(
    (a, b) => b[1] - a[1]
  )[0];
  if (!top || top[1] / dismissed < 0.5) return null;
  switch (top[0]) {
    case "too_tight":
      return "Mostly dismissed as flagged too early or too often: loosen this rule's threshold.";
    case "handled":
      return "Mostly dismissed as already handled: it is raised after people have acted. Raise it earlier, or not at all.";
    case "not_applicable":
      return "Mostly dismissed as not applying to the job: it fits some jobs and not others.";
    case "wrong_person":
      return "Mostly dismissed as not theirs to decide: it is reaching the wrong person.";
    default:
      return null;
  }
}

/** What the numbers say about a rule's threshold, in a sentence, or null when there is too little to go on. */
export function tuningHint(c: Counts): string | null {
  const chose = c.approved + c.dismissed + c.ignored;
  if (chose < MIN_DECISIONS_FOR_HINT) return null;
  if (c.dismissed / chose >= 0.5)
    return "Mostly dismissed: the threshold may be too tight, or it flags things people already handle.";
  if (c.ignored / chose >= 0.5)
    return "Mostly left past its need-by date: check whether the right person sees it, or whether it matters.";
  if (c.approved / chose >= 0.8)
    return "Almost always approved: a candidate to raise earlier, or to run without asking.";
  return null;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Per-rule counts from the decision log over the last `days` days, busiest rules first. */
export async function ruleStats(
  d: Db,
  days = 90,
  now = new Date()
): Promise<RuleStat[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const rows = await d
    .select({
      agent: agentEvents.agent,
      rule: agentEvents.rule,
      event: agentEvents.event,
      n: sql<number>`count(*)`,
    })
    .from(agentEvents)
    .where(gte(agentEvents.at, since))
    .groupBy(agentEvents.agent, agentEvents.rule, agentEvents.event);
  // Time to decide: each decision against the latest "raised" of the same item before it.
  const waits = (await d.execute(sql`
    SELECT e.agent, e.rule,
      TIMESTAMPDIFF(MINUTE,
        (SELECT MAX(r.at) FROM agent_events r
          WHERE r.itemId = e.itemId AND r.event = 'raised' AND r.at <= e.at),
        e.at) AS minutes
    FROM agent_events e
    WHERE e.event IN ('approved', 'dismissed') AND e.at >= ${since}
  `)) as unknown as [{ agent: string; rule: string; minutes: number | null }[]];
  const key = (a: string, r: string) => `${a}:${r}`;
  const byRule = new Map<string, Counts & { agent: string; rule: string }>();
  for (const r of rows) {
    const k = key(r.agent, r.rule);
    const c = byRule.get(k) ?? {
      agent: r.agent,
      rule: r.rule,
      raised: 0,
      approved: 0,
      dismissed: 0,
      ignored: 0,
      failed: 0,
      resolved: 0,
    };
    if (r.event in c) (c as Record<string, unknown>)[r.event] = Number(r.n);
    byRule.set(k, c);
  }
  const reasonRows = await d
    .select({
      agent: agentEvents.agent,
      rule: agentEvents.rule,
      reason: agentEvents.reason,
      n: sql<number>`count(*)`,
    })
    .from(agentEvents)
    .where(
      and(
        gte(agentEvents.at, since),
        eq(agentEvents.event, "dismissed"),
        isNotNull(agentEvents.reason)
      )
    )
    .groupBy(agentEvents.agent, agentEvents.rule, agentEvents.reason);
  const reasonsBy = new Map<string, Partial<Record<DismissReason, number>>>();
  for (const r of reasonRows) {
    if (!r.reason || !(r.reason in DISMISS_REASONS)) continue;
    const k = key(r.agent, r.rule);
    reasonsBy.set(k, {
      ...(reasonsBy.get(k) ?? {}),
      [r.reason]: Number(r.n),
    });
  }
  const waitBy = new Map<string, number[]>();
  for (const w of waits[0] ?? [])
    if (w.minutes != null)
      waitBy.set(key(w.agent, w.rule), [
        ...(waitBy.get(key(w.agent, w.rule)) ?? []),
        Number(w.minutes) / 60,
      ]);
  return Array.from(byRule.values())
    .filter(c => c.agent in AGENTS)
    .map(c => {
      const chose = c.approved + c.dismissed + c.ignored;
      const m = median(waitBy.get(key(c.agent, c.rule)) ?? []);
      const reasons = reasonsBy.get(key(c.agent, c.rule)) ?? {};
      return {
        ...c,
        agent: c.agent as AgentKey,
        agentName: AGENTS[c.agent as AgentKey].name,
        actedRate: chose ? c.approved / chose : null,
        medianHoursToDecide: m == null ? null : Math.round(m * 10) / 10,
        hint: reasonHint(reasons, c.dismissed) ?? tuningHint(c),
        reasons,
      };
    })
    .sort((a, b) => b.raised - a.raised || a.rule.localeCompare(b.rule));
}
