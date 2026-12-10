import { and, desc, eq, gte, inArray, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { agentItems, projects, users } from "../../../drizzle/schema";
import type { User } from "../../../drizzle/schema";
import {
  AGENT_KEYS,
  sortItems,
  type AgentAction,
  type AgentItemStatus,
  type AgentItemView,
  type AgentKey,
  type AgentSeverity,
} from "../../../shared/agents";
import type { Privilege } from "../../../shared/domain";
import { db } from "../../db";
import { can, type SecurityData } from "../../security/access";
import { hasJobModuleAccess, sec } from "../../security/guard";
import { notifyUsers } from "../events";
import { draftRfis } from "../assistant/drawingReview";
import { logEvents } from "./index";

type Ctx = Parameters<typeof sec>[0];
type Row = typeof agentItems.$inferSelect;

/** May this person see the row, and decide it? Rows with no job need the privilege company-wide. */
export function access(
  s: SecurityData,
  r: Pick<Row, "projectId" | "viewPriv" | "decidePriv" | "financial">
) {
  if (s.isAdmin) return { see: true, decide: true };
  if (!hasJobModuleAccess(s)) return { see: false, decide: false };
  const pid = r.projectId;
  const see =
    can(s, r.viewPriv as Privilege, pid) &&
    (pid == null || can(s, "project.view", pid)) &&
    (!r.financial || (pid != null && can(s, "project.financials", pid)));
  return { see, decide: see && can(s, r.decidePriv as Privilege, pid) };
}

/** Cost per day and dollars at risk are job cost: shown only to people who see the job's financials. */
export function seesMoney(s: SecurityData, projectId: number | null) {
  return (
    s.isAdmin || (projectId != null && can(s, "project.financials", projectId))
  );
}

/** Runs an approved action. Throws with a message for the person when it cannot. */
export async function runAction(a: AgentAction, ctx: Ctx): Promise<string> {
  const actor: User = ctx.user;
  switch (a.type) {
    case "notify": {
      const sent = await notifyUsers(
        a.userIds,
        { title: a.title, body: a.body, link: a.link ?? undefined },
        "other",
        actor
      );
      if (!sent.length)
        return "No one was notified: their notification settings turn these off.";
      return `Notified ${sent.length} ${sent.length === 1 ? "person" : "people"}.`;
    }
    case "create_log": {
      // Through the log's own create, as the approver: the same privilege checks, numbering and SLA clock.
      const { appRouter } = await import("../../routers");
      const item = await appRouter.createCaller(ctx as never).wf.create({
        appKey: a.appKey,
        projectId: a.projectId,
        title: a.title,
        description: a.description,
        linkedDeliveryId: a.linkedDeliveryId,
        customFields: a.customFields,
      });
      return `Opened ${(item as { label?: string }).label ?? "a log item"}.`;
    }
    case "draft_rfis": {
      const r = await draftRfis(ctx as never, {
        reviewId: a.reviewId,
        findingIds: a.findingIds,
      });
      if (!r.created.length)
        return `No RFIs drafted: ${r.skipped.map(x => x.why).join("; ") || "nothing to draft"}.`;
      return `Drafted ${r.created.map(x => x.label).join(", ")}. They stay in Draft until you send them.`;
    }
  }
}

/**
 * Approve runs the proposal's action once; dismiss sets it aside until its condition clears. The status change is
 * claimed first, so two people approving at once run the action once.
 */
export async function decide(
  ctx: Ctx,
  id: number,
  decision: "approve" | "dismiss"
) {
  const d = await db();
  const [row] = await d
    .select()
    .from(agentItems)
    .where(eq(agentItems.id, id))
    .limit(1);
  const s = await sec(ctx);
  if (!row || !access(s, row).see)
    throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  if (!access(s, row).decide)
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You cannot decide this item on this job.",
    });
  if (decision === "approve" && !row.action)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "This item is a risk the agent is watching. There is nothing to approve.",
    });
  const now = new Date();
  const claimed = await d
    .update(agentItems)
    .set({
      status: decision === "approve" ? "done" : "dismissed",
      decision: decision === "approve" ? "approved" : "dismissed",
      decidedBy: ctx.user.id,
      decidedAt: now,
      result: decision === "approve" ? "Running" : null,
    })
    .where(
      and(eq(agentItems.id, id), inArray(agentItems.status, ["open", "failed"]))
    );
  if ((claimed as unknown as [{ affectedRows: number }])[0].affectedRows !== 1)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Someone already decided this item, or it has cleared.",
    });
  const event = {
    itemId: id,
    agent: row.agent,
    rule: row.rule,
    userId: ctx.user.id,
    score: row.score,
  };
  if (decision === "dismiss") {
    await logEvents(d, [{ ...event, event: "dismissed" }]);
    return { status: "dismissed" as const, result: null };
  }
  try {
    const result = await runAction(row.action!, ctx);
    await d.update(agentItems).set({ result }).where(eq(agentItems.id, id));
    await logEvents(d, [{ ...event, event: "approved" }]);
    return { status: "done" as const, result };
  } catch (e) {
    const result =
      `Failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500);
    await d
      .update(agentItems)
      .set({ status: "failed", result })
      .where(eq(agentItems.id, id));
    await logEvents(d, [{ ...event, event: "failed" }]);
    return { status: "failed" as const, result };
  }
}

/** Open items, plus anything decided in the last week, that this person may see. */
export async function visibleItems(ctx: Ctx, agent?: AgentKey) {
  const d = await db();
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const rows = await d
    .select({
      item: agentItems,
      projectCode: projects.code,
      projectName: projects.name,
      decidedByName: users.name,
    })
    .from(agentItems)
    .leftJoin(projects, eq(projects.id, agentItems.projectId))
    .leftJoin(users, eq(users.id, agentItems.decidedBy))
    .where(
      and(
        agent
          ? eq(agentItems.agent, agent)
          : inArray(agentItems.agent, AGENT_KEYS),
        or(
          inArray(agentItems.status, ["open", "failed"]),
          gte(agentItems.decidedAt, weekAgo)
        )
      )
    )
    .orderBy(desc(agentItems.lastSeenAt))
    .limit(1000);
  const s = await sec(ctx);
  const out: AgentItemView[] = [];
  for (const { item: r, projectCode, projectName, decidedByName } of rows) {
    const a = access(s, r);
    if (!a.see) continue;
    const money = seesMoney(s, r.projectId);
    out.push({
      id: r.id,
      agent: r.agent as AgentKey,
      rule: r.rule,
      projectId: r.projectId,
      projectCode,
      projectName,
      severity: r.severity as AgentSeverity,
      title: r.title,
      detail: r.detail,
      why: r.why,
      link: r.link,
      needBy: r.needBy,
      actionLabel: r.action?.label ?? null,
      status: r.status as AgentItemStatus,
      canDecide: a.decide,
      firstSeenAt: r.firstSeenAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decidedByName,
      result: r.result,
      score: r.score,
      scoreWhy: r.scoreWhy,
      floatDays: r.floatDays,
      ownerName: r.ownerName,
      costPerDay: money ? r.costPerDay : null,
      dollarsAtRisk: money ? r.dollarsAtRisk : null,
      chainKey: r.chainKey,
      links: r.links ?? null,
    });
  }
  return sortItems(out);
}
