import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { agentItems, projects } from "../../../drizzle/schema";
import {
  AGENTS,
  dedupeKey,
  type AgentFinding,
  type AgentKey,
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
import type { AgentCheck, AgentContext } from "./types";

export const CHECKS: Partial<Record<AgentKey, AgentCheck>> = {
  schedule: scheduleAgent,
  crew: crewAgent,
  delivery: deliveryAgent,
  drawings: drawingsAgent,
  financial: financialAgent,
  logs: logsAgent,
};

/** The agents run at most this often; the five-minute sweep calls in more often than that. */
export const RUN_EVERY_MS = 15 * 60_000;
const LAST_RUN = "agents_last_run";

/**
 * Stores one agent's findings: a finding seen before refreshes its row, a new one adds a row, and a row the agent no
 * longer finds is resolved. A proposal someone already dismissed or approved stays that way while it is still found;
 * once its condition clears and comes back, it is raised again.
 */
export async function storeFindings(
  d: Db,
  agent: AgentKey,
  findings: AgentFinding[]
) {
  const now = new Date();
  const byKey = new Map<string, AgentFinding>();
  for (const f of findings) byKey.set(dedupeKey(agent, f), f);
  const keys = Array.from(byKey.keys());
  const existing = keys.length
    ? await d
        .select()
        .from(agentItems)
        .where(inArray(agentItems.dedupeKey, keys))
    : [];
  const have = new Map(existing.map(r => [r.dedupeKey, r]));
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
    };
    const row = have.get(key);
    if (!row) {
      await d
        .insert(agentItems)
        .values({ agent, dedupeKey: key, ...fields, firstSeenAt: now });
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
        })
        .where(eq(agentItems.id, row.id));
      raised++;
    } else if (row.status === "open" || row.status === "failed")
      await d.update(agentItems).set(fields).where(eq(agentItems.id, row.id));
    else
      await d
        .update(agentItems)
        .set({ lastSeenAt: now })
        .where(eq(agentItems.id, row.id));
  }
  // Anything this agent raised before and did not find now has cleared.
  const cleared = await d
    .update(agentItems)
    .set({ status: "resolved", resolvedAt: now })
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
  return {
    raised,
    cleared: (cleared as unknown as [{ affectedRows: number }])[0].affectedRows,
  };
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
  return { d, today, jobs };
}

/** Runs every live agent once. One agent failing does not stop the others. */
export async function runAgents(opts: { force?: boolean } = {}) {
  const last = await getSetting<number>(LAST_RUN, 0);
  if (!opts.force && Date.now() - last < RUN_EVERY_MS) return null;
  await setSetting(LAST_RUN, Date.now());
  const d = await db();
  const c = await loadContext(d);
  const out: Partial<Record<AgentKey, { raised: number; cleared: number }>> =
    {};
  for (const [agent, check] of Object.entries(CHECKS) as [
    AgentKey,
    AgentCheck,
  ][]) {
    if (!AGENTS[agent].live) continue;
    try {
      out[agent] = await storeFindings(d, agent, await check(c));
    } catch (e) {
      console.warn(
        `[agents] ${agent} failed:`,
        e instanceof Error ? e.message : e
      );
    }
  }
  return out;
}

export async function lastRunAt(): Promise<number | null> {
  return (await getSetting<number>(LAST_RUN, 0)) || null;
}
