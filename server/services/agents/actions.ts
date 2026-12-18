import { and, desc, eq, gte, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
import { agentItems, projects, users } from "../../../drizzle/schema";
import type { User } from "../../../drizzle/schema";
import {
  AGENT_KEYS,
  REOPEN_MINUTES,
  SNOOZE_MAX_DAYS,
  addDays,
  sortItems,
  type DismissReason,
  type AgentAction,
  type AgentItemStatus,
  type AgentItemView,
  type AgentKey,
  type AgentSeverity,
} from "../../../shared/agents";
import type { Privilege } from "../../../shared/domain";
import { db } from "../../db";
import { can, type SecurityData } from "../../security/access";
import { hasJobModuleAccess, loadSecurity, sec } from "../../security/guard";
import { orgToday } from "../calendars";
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
  decision: "approve" | "dismiss",
  why: { reason?: DismissReason; note?: string } = {}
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
      decisionReason: decision === "dismiss" ? (why.reason ?? null) : null,
      decisionNote:
        decision === "dismiss" && why.note?.trim()
          ? why.note.trim().slice(0, 255)
          : null,
      // A decision ends a snooze: the card is answered, not waiting.
      snoozedUntil: null,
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
    await logEvents(d, [
      { ...event, event: "dismissed", reason: why.reason ?? null },
    ]);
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
  const assignee = alias(users, "assignee");
  const rows = await d
    .select({
      item: agentItems,
      projectCode: projects.code,
      projectName: projects.name,
      decidedByName: users.name,
      assignedName: assignee.name,
    })
    .from(agentItems)
    .leftJoin(projects, eq(projects.id, agentItems.projectId))
    .leftJoin(users, eq(users.id, agentItems.decidedBy))
    .leftJoin(assignee, eq(assignee.id, agentItems.assignedUserId))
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
  const reopenFrom = Date.now() - REOPEN_MINUTES * 60_000;
  for (const {
    item: r,
    projectCode,
    projectName,
    decidedByName,
    assignedName,
  } of rows) {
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
      snoozedUntil: r.snoozedUntil,
      assignedUserId: r.assignedUserId,
      assignedName: r.assignedUserId != null ? assignedName : null,
      assignedToMe: r.assignedUserId === ctx.user.id,
      decisionReason: (r.decisionReason as DismissReason | null) ?? null,
      decisionNote: r.decisionNote,
      canReopen:
        a.decide &&
        r.status === "dismissed" &&
        r.decidedAt != null &&
        r.decidedAt.getTime() >= reopenFrom,
    });
  }
  return sortItems(out);
}

/** The row, checked: the person can see it, can decide it, and it is still waiting. */
async function openRow(ctx: Ctx, id: number) {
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
  if (row.status !== "open" && row.status !== "failed")
    throw new TRPCError({
      code: "CONFLICT",
      message: "Someone already decided this item, or it has cleared.",
    });
  return { d, row };
}

const eventOf = (row: Row, userId: number) => ({
  itemId: row.id,
  agent: row.agent,
  rule: row.rule,
  userId,
  score: row.score,
});

/**
 * Hides a card until `until`. A snooze past the need-by day needs `pastNeedBy`, so nobody sleeps through a deadline
 * by accident. It comes back early if its severity rises (storeFindings), and a null `until` wakes it now.
 */
export async function snooze(
  ctx: Ctx,
  id: number,
  until: string | null,
  pastNeedBy = false
) {
  const { d, row } = await openRow(ctx, id);
  if (until != null) {
    const today = await orgToday();
    if (until <= today)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Pick a day after today.",
      });
    if (until > addDays(today, SNOOZE_MAX_DAYS))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `A card can be snoozed for ${SNOOZE_MAX_DAYS} days at most.`,
      });
    if (row.needBy && until > row.needBy && !pastNeedBy)
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "That is after the day a decision is needed by.",
      });
  }
  await d
    .update(agentItems)
    .set({ snoozedUntil: until })
    .where(
      and(eq(agentItems.id, id), inArray(agentItems.status, ["open", "failed"]))
    );
  await logEvents(d, [
    { ...eventOf(row, ctx.user.id), event: until ? "snoozed" : "reopened" },
  ]);
  return { snoozedUntil: until };
}

/** Active people who could decide this row: who a card can be handed to. */
export async function assignees(ctx: Ctx, id: number) {
  const { d, row } = await openRow(ctx, id);
  const people = await d
    .select()
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(users.name);
  const out: { id: number; name: string }[] = [];
  for (const u of people) {
    if (!access(await loadSecurity(u as User), row).decide) continue;
    out.push({ id: u.id, name: u.name ?? u.email ?? `User ${u.id}` });
  }
  return out;
}

/**
 * Hands a card to someone who can decide it, or takes it back with a null `userId`. They answer for it until it
 * clears, ahead of the owner the agents worked out, and they are told.
 */
export async function assign(ctx: Ctx, id: number, userId: number | null) {
  const { d, row } = await openRow(ctx, id);
  let name: string | null = null;
  if (userId != null) {
    const [to] = await d
      .select()
      .from(users)
      .where(and(eq(users.id, userId), eq(users.isActive, true)))
      .limit(1);
    if (!to || !access(await loadSecurity(to as User), row).decide)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "That person cannot decide this item on this job.",
      });
    name = to.name ?? to.email ?? null;
  }
  await d
    .update(agentItems)
    .set({
      assignedUserId: userId,
      assignedBy: userId != null ? ctx.user.id : null,
      // Handing a card over is asking for an answer now: a snooze does not travel with it.
      ...(userId != null ? { snoozedUntil: null } : {}),
    })
    .where(
      and(eq(agentItems.id, id), inArray(agentItems.status, ["open", "failed"]))
    );
  await logEvents(d, [{ ...eventOf(row, ctx.user.id), event: "assigned" }]);
  if (userId != null && userId !== ctx.user.id)
    await notifyUsers(
      [userId],
      {
        title: `Handed to you: ${row.title}`.slice(0, 255),
        body: row.detail ?? row.why.slice(0, 500),
        link: row.link ?? "/agents",
      },
      "assignment",
      ctx.user
    ).catch(e =>
      console.warn(
        "[agents] hand-off notification failed:",
        e instanceof Error ? e.message : e
      )
    );
  return { assignedUserId: userId, assignedName: name };
}

/**
 * Puts a dismissed proposal back, within `REOPEN_MINUTES` of the dismissal. An approved one is not undone: its
 * notification or log item already exists.
 */
export async function reopen(ctx: Ctx, id: number) {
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
  const from = new Date(Date.now() - REOPEN_MINUTES * 60_000);
  const claimed = await d
    .update(agentItems)
    .set({
      status: "open",
      decision: null,
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      decisionNote: null,
    })
    .where(
      and(
        eq(agentItems.id, id),
        eq(agentItems.status, "dismissed"),
        gte(agentItems.decidedAt, from)
      )
    );
  if ((claimed as unknown as [{ affectedRows: number }])[0].affectedRows !== 1)
    throw new TRPCError({
      code: "CONFLICT",
      message: `A dismissal can be undone for ${REOPEN_MINUTES} minutes. This one has passed, or the item has cleared.`,
    });
  await logEvents(d, [{ ...eventOf(row, ctx.user.id), event: "reopened" }]);
  return { status: "open" as const };
}
