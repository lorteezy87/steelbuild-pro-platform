import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { agentEvents, agentItems, projects } from "../../../drizzle/schema";
import {
  AGENTS,
  dedupeKey,
  severityRose,
  type AgentFinding,
  type AgentSeverity,
  type AgentKey,
  type ScoredFinding,
} from "../../../shared/agents";
import { getSetting, setSetting } from "../../bootstrap";
import { db, type Db } from "../../db";
import { orgToday } from "../calendars";
import { scheduleAgent } from "./schedule";
import { crewAgent } from "./crew";
import { deliveryAgent } from "./delivery";
import { drawingsAgent } from "./drawings";
import { financialAgent } from "./financial";
import { logsAgent } from "./logs";
import { chainAgent } from "./chain";
import { equipmentAgent } from "./equipment";
import { safetyAgent } from "./safety";
import { rankAll } from "./enrich";
import { notifyRaised } from "./notifyRaised";
import { remindOpen } from "./remind";
import { loadMutes, loadOffRules, loadThresholds } from "./settings";
import { isMuted, ruleKey } from "../../../shared/agentRules";
import type { AgentCheck, AgentContext } from "./types";

export const CHECKS: Partial<Record<AgentKey, AgentCheck>> = {
  schedule: scheduleAgent,
  crew: crewAgent,
  delivery: deliveryAgent,
  drawings: drawingsAgent,
  financial: financialAgent,
  logs: logsAgent,
  chain: chainAgent,
  equipment: equipmentAgent,
  safety: safetyAgent,
};

export type AgentEvent =
  | "raised"
  | "approved"
  | "dismissed"
  | "ignored"
  | "failed"
  | "resolved"
  | "snoozed"
  | "assigned"
  | "reopened"
  | "reminded";

/** Adds to the decision log (agent_events). */
export async function logEvents(
  d: Db,
  rows: {
    itemId: number;
    agent: string;
    rule: string;
    event: AgentEvent;
    userId?: number | null;
    score?: number;
    reason?: string | null;
  }[]
) {
  if (!rows.length) return;
  await d.insert(agentEvents).values(
    rows.map(r => ({
      itemId: r.itemId,
      agent: r.agent,
      rule: r.rule,
      event: r.event,
      userId: r.userId ?? null,
      score: r.score ?? 0,
      reason: r.reason ?? null,
    }))
  );
}

/** The agents run at most this often; the five-minute sweep calls in more often than that. */
export const RUN_EVERY_MS = 15 * 60_000;
const LAST_RUN = "agents_last_run";
/** Company setting: false stops agent flags from notifying anyone (they still show on the Agents screen). */
export const NOTIFY_ON_RAISE = "agents_notify_on_raise";

/**
 * Stores one agent's findings: a finding seen before refreshes its row, a new one adds a row, and a row the agent no
 * longer finds is resolved. A proposal someone already dismissed or approved stays that way while it is still found;
 * once its condition clears and comes back, it is raised again.
 */
export async function storeFindings(
  d: Db,
  agent: AgentKey,
  findings: (AgentFinding | ScoredFinding)[]
) {
  const now = new Date();
  const byKey = new Map<string, AgentFinding | ScoredFinding>();
  for (const f of findings) byKey.set(dedupeKey(agent, f), f);
  const keys = Array.from(byKey.keys());
  const existing = keys.length
    ? await d
        .select()
        .from(agentItems)
        .where(inArray(agentItems.dedupeKey, keys))
    : [];
  const have = new Map(existing.map(r => [r.dedupeKey, r]));
  const events: Parameters<typeof logEvents>[1] = [];
  let raised = 0;
  for (const [key, f] of byKey) {
    const fields = {
      rule: f.rule,
      projectId: f.projectId,
      severity: f.severity,
      title: f.title.slice(0, 255),
      detail: f.detail ? f.detail.slice(0, 500) : null,
      why: f.why,
      link: f.link ?? null,
      needBy: f.needBy ?? null,
      action: f.action ?? null,
      viewPriv: f.viewPriv ?? "project.view",
      decidePriv: f.decidePriv ?? "project.edit",
      financial: f.financial ?? false,
      lastSeenAt: now,
      ...("score" in f
        ? {
            score: f.score,
            scoreWhy: f.scoreWhy.slice(0, 255),
            floatDays: f.floatDays,
            ownerUserId: f.ownerUserId,
            ownerName: f.ownerName ? f.ownerName.slice(0, 120) : null,
            costPerDay: f.costPerDay,
            dollarsAtRisk: f.dollarsAtRisk,
            chainKey: f.chainKey,
          }
        : {}),
      links: f.links ?? null,
    };
    const row = have.get(key);
    const score = "score" in f ? f.score : 0;
    if (!row) {
      const [ins] = await d
        .insert(agentItems)
        .values({ agent, dedupeKey: key, ...fields, firstSeenAt: now })
        .$returningId();
      events.push({
        itemId: ins.id,
        agent,
        rule: f.rule,
        event: "raised",
        score,
      });
      raised++;
    } else if (row.status === "resolved") {
      await d
        .update(agentItems)
        .set({
          ...fields,
          status: "open",
          firstSeenAt: now,
          decision: null,
          decidedBy: null,
          decidedAt: null,
          result: null,
          resolvedAt: null,
          ignoredAt: null,
          // It cleared and came back: a new finding, with nobody's snooze, hand-off or reason on it.
          snoozedUntil: null,
          assignedUserId: null,
          assignedBy: null,
          decisionReason: null,
          decisionNote: null,
          remindStage: 0,
          remindedAt: null,
        })
        .where(eq(agentItems.id, row.id));
      events.push({
        itemId: row.id,
        agent,
        rule: f.rule,
        event: "raised",
        score,
      });
      raised++;
    } else if (row.status === "open" || row.status === "failed")
      // The due date stands from when it was first set: "today" on Monday is still Monday on Tuesday.
      await d
        .update(agentItems)
        .set({
          ...fields,
          needBy:
            row.needBy && (!fields.needBy || row.needBy < fields.needBy)
              ? row.needBy
              : fields.needBy,
          // A snooze was a call on the finding as it stood. Worse than that, it comes back now.
          ...(row.snoozedUntil &&
          severityRose(row.severity as AgentSeverity, f.severity)
            ? { snoozedUntil: null }
            : {}),
        })
        .where(eq(agentItems.id, row.id));
    else
      await d
        .update(agentItems)
        .set({ lastSeenAt: now })
        .where(eq(agentItems.id, row.id));
  }
  // Anything this agent raised before and did not find now has cleared.
  const gone = await d
    .select({
      id: agentItems.id,
      rule: agentItems.rule,
      score: agentItems.score,
    })
    .from(agentItems)
    .where(
      and(
        eq(agentItems.agent, agent),
        ne(agentItems.status, "resolved"),
        keys.length
          ? sql`${agentItems.dedupeKey} NOT IN (${sql.join(
              keys.map(k => sql`${k}`),
              sql`, `
            )})`
          : sql`1 = 1`
      )
    );
  if (gone.length)
    await d
      .update(agentItems)
      .set({ status: "resolved", resolvedAt: now })
      .where(
        inArray(
          agentItems.id,
          gone.map(g => g.id)
        )
      );
  for (const g of gone)
    events.push({
      itemId: g.id,
      agent,
      rule: g.rule,
      event: "resolved",
      score: g.score,
    });
  await logEvents(d, events);
  return {
    raised,
    cleared: gone.length,
    raisedIds: events.filter(e => e.event === "raised").map(e => e.itemId),
  };
}

/**
 * A proposal whose need-by day passed with nobody approving or dismissing it was ignored. Logged once per item, so
 * the rules screen can tell a rule people act on from one they scroll past.
 */
export async function markIgnored(d: Db, today: string) {
  const rows = await d
    .select({
      id: agentItems.id,
      agent: agentItems.agent,
      rule: agentItems.rule,
      score: agentItems.score,
    })
    .from(agentItems)
    .where(
      and(
        eq(agentItems.status, "open"),
        isNotNull(agentItems.action),
        sql`JSON_TYPE(${agentItems.action}) <> 'NULL'`,
        isNull(agentItems.ignoredAt),
        lt(agentItems.needBy, today),
        // Snoozed past its need-by on purpose is a decision to wait, not a card nobody looked at.
        or(isNull(agentItems.snoozedUntil), lte(agentItems.snoozedUntil, today))
      )
    );
  if (!rows.length) return 0;
  await d
    .update(agentItems)
    .set({ ignoredAt: new Date() })
    .where(
      inArray(
        agentItems.id,
        rows.map(r => r.id)
      )
    );
  await logEvents(
    d,
    rows.map(r => ({
      itemId: r.id,
      agent: r.agent,
      rule: r.rule,
      event: "ignored" as const,
      score: r.score,
    }))
  );
  return rows.length;
}

export async function loadContext(d: Db): Promise<AgentContext> {
  const today = await orgToday();
  const jobs = await d
    .select({
      id: projects.id,
      code: projects.code,
      name: projects.name,
      managerId: projects.managerId,
      deadline: projects.deadline,
      projectedFinish: projects.projectedFinish,
    })
    .from(projects)
    .where(eq(projects.state, "active"));
  const [t, off, mutes] = await Promise.all([
    loadThresholds(),
    loadOffRules(d),
    loadMutes(d, today),
  ]);
  return { d, today, jobs, t, off, mutes };
}

/**
 * Drops what the company switched off and what a job muted, before anything is ranked or stored. A finding dropped
 * here is not found as far as the store goes, so its open card resolves on this run.
 */
export function allowed(
  c: Pick<AgentContext, "today" | "off" | "mutes">,
  agent: AgentKey,
  findings: AgentFinding[]
): AgentFinding[] {
  if (!c.off.size && !c.mutes.length) return findings;
  return findings.filter(
    f =>
      !c.off.has(ruleKey(agent, f.rule)) &&
      !isMuted(
        c.mutes,
        { projectId: f.projectId, agent, rule: f.rule },
        c.today
      )
  );
}

/**
 * Runs every live agent once. All findings are ranked together (float, dollars, owner, linked risks), then each
 * agent's are stored. One agent failing does not stop the others, and does not clear what it raised before.
 */
export async function runAgents(opts: { force?: boolean } = {}) {
  const last = await getSetting<number>(LAST_RUN, 0);
  if (!opts.force && Date.now() - last < RUN_EVERY_MS) return null;
  await setSetting(LAST_RUN, Date.now());
  const d = await db();
  const c = await loadContext(d);
  const found = new Map<AgentKey, AgentFinding[]>();
  for (const [agent, check] of Object.entries(CHECKS) as [
    AgentKey,
    AgentCheck,
  ][]) {
    if (!AGENTS[agent].live) continue;
    try {
      found.set(agent, allowed(c, agent, await check(c)));
    } catch (e) {
      console.warn(
        `[agents] ${agent} failed:`,
        e instanceof Error ? e.message : e
      );
    }
  }
  let ranked: Map<AgentKey, (AgentFinding | ScoredFinding)[]>;
  try {
    ranked = await rankAll(c, found);
  } catch (e) {
    // Ranking is extra: if it fails, the findings still land, unranked.
    console.warn(
      "[agents] ranking failed:",
      e instanceof Error ? e.message : e
    );
    ranked = found;
  }
  const out: Partial<Record<AgentKey, { raised: number; cleared: number }>> =
    {};
  const raised: number[] = [];
  for (const [agent, list] of ranked)
    try {
      const r = await storeFindings(d, agent, list);
      out[agent] = { raised: r.raised, cleared: r.cleared };
      raised.push(...r.raisedIds);
    } catch (e) {
      console.warn(
        `[agents] storing ${agent} failed:`,
        e instanceof Error ? e.message : e
      );
    }
  // Before the ignored mark: a proposal gets its past-due reminder on the run that finds it past due.
  await remindOpen(d, c.today).catch(e =>
    console.warn(
      "[agents] reminders failed:",
      e instanceof Error ? e.message : e
    )
  );
  await markIgnored(d, c.today);
  // Tell the owner about new high or decision-needed flags; a failure here never undoes the run.
  if (raised.length && (await getSetting<boolean>(NOTIFY_ON_RAISE, true)))
    await notifyRaised(d, raised).catch(e =>
      console.warn(
        "[agents] notifying raised flags failed:",
        e instanceof Error ? e.message : e
      )
    );
  return out;
}

export async function lastRunAt(): Promise<number | null> {
  return (await getSetting<number>(LAST_RUN, 0)) || null;
}
