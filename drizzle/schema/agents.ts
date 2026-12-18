import {
  boolean,
  double,
  index,
  int,
  json,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { day, id } from "./columns";
import { projects } from "./jobs";
import { users } from "./organization";
import type { AgentAction, ChainLink } from "../../shared/agents";

/**
 * What the project agents found (shared/agents.ts). One row per agent, rule and subject: a check that finds the same
 * thing again refreshes the row instead of adding one, and a row whose condition has cleared is marked resolved.
 * A row with an action is a proposal: nothing runs until someone with `decidePriv` on the job approves it.
 */
export const agentItems = mysqlTable(
  "agent_items",
  {
    id: id(),
    /** schedule | crew | delivery | drawings | financial | logs | chain */
    agent: varchar("agent", { length: 16 }).notNull(),
    /** `${agent}:${rule}:${subject}`: the same finding on the next run lands on this row. */
    dedupeKey: varchar("dedupeKey", { length: 160 }).notNull(),
    rule: varchar("rule", { length: 32 }).notNull(),
    projectId: int("projectId").references(() => projects.id, {
      onDelete: "cascade",
    }),
    /** high | medium | low */
    severity: varchar("severity", { length: 8 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    detail: varchar("detail", { length: 500 }),
    /** The "Why?": what the agent saw, in plain words. */
    why: text("why").notNull(),
    /** Where the row goes in the app. */
    link: varchar("link", { length: 500 }),
    /** The day a decision is needed by, for proposals. */
    needBy: day("needBy"),
    /** Null for a risk the agent only watches. */
    action: json("action").$type<AgentAction | null>(),
    /** open | done | dismissed | resolved | failed */
    status: varchar("status", { length: 12 }).default("open").notNull(),
    /** Privilege on the job needed to see the row and to decide it. */
    viewPriv: varchar("viewPriv", { length: 32 })
      .default("project.view")
      .notNull(),
    decidePriv: varchar("decidePriv", { length: 32 })
      .default("project.edit")
      .notNull(),
    financial: boolean("financial").default(false).notNull(),
    firstSeenAt: timestamp("firstSeenAt").defaultNow().notNull(),
    lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
    /** approved | dismissed, once someone has decided. */
    decision: varchar("decision", { length: 12 }),
    decidedBy: int("decidedBy"),
    decidedAt: timestamp("decidedAt"),
    /** What happened when the action ran, or why it failed. */
    result: varchar("result", { length: 500 }),
    resolvedAt: timestamp("resolvedAt"),
    /** 0-100, from severity, float on the work it holds and dollars at risk (shared/agents.ts scoreFinding). */
    score: int("score").default(0).notNull(),
    /** The reasons for the score, in words. */
    scoreWhy: varchar("scoreWhy", { length: 255 }),
    /** Least total float on the tasks it holds up, in days. Null when it holds up no task. */
    floatDays: double("floatDays"),
    /** Who has to act: a user, or a party (the fabricator, the EOR) with no user. */
    ownerUserId: int("ownerUserId"),
    ownerName: varchar("ownerName", { length: 120 }),
    /** The job's average daily field cost (labor and equipment), from recent daily reports. */
    costPerDay: double("costPerDay"),
    dollarsAtRisk: double("dollarsAtRisk"),
    /** "seq{taskId}" on a linked risk and on every finding that is one of its links. */
    chainKey: varchar("chainKey", { length: 32 }),
    /** Linked risks only: each link and whether it holds. */
    links: json("links").$type<ChainLink[] | null>(),
    /** Set once, when the need-by day passed with no decision. */
    ignoredAt: timestamp("ignoredAt"),
    /** Hidden from the queues until this day. Cleared early when the finding's severity rises. */
    snoozedUntil: day("snoozedUntil"),
    /** Handed to this person by `assignedBy`: they answer for it until it clears, ahead of the computed owner. */
    assignedUserId: int("assignedUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    assignedBy: int("assignedBy"),
    /** Why it was dismissed (shared/agents.ts DISMISS_REASONS), with an optional note. */
    decisionReason: varchar("decisionReason", { length: 24 }),
    decisionNote: varchar("decisionNote", { length: 255 }),
    /** Reminders already sent for this proposal: 0 none, 1 the day before need-by, 2 past need-by. */
    remindStage: int("remindStage").default(0).notNull(),
    remindedAt: timestamp("remindedAt"),
  },
  t => [
    uniqueIndex("agent_item_key").on(t.dedupeKey),
    index("agent_item_status").on(t.status, t.agent),
    index("agent_item_project").on(t.projectId, t.status),
    index("agent_item_decided").on(t.decidedAt),
  ]
);
export type AgentItemRow = typeof agentItems.$inferSelect;

/**
 * Every turn in a finding's life, for tuning the rules: raised, approved, dismissed, ignored (need-by passed with no
 * decision), failed (the approved action threw) and resolved (the condition cleared). Never updated, only added to.
 */
export const agentEvents = mysqlTable(
  "agent_events",
  {
    id: id(),
    itemId: int("itemId")
      .notNull()
      .references(() => agentItems.id, { onDelete: "cascade" }),
    agent: varchar("agent", { length: 16 }).notNull(),
    rule: varchar("rule", { length: 32 }).notNull(),
    /** raised | approved | dismissed | ignored | failed | resolved | snoozed | assigned | reopened | reminded */
    event: varchar("event", { length: 12 }).notNull(),
    /** Dismissals only: the reason given, so a rule's statistics can say why people set it aside. */
    reason: varchar("reason", { length: 24 }),
    userId: int("userId").references(() => users.id, { onDelete: "set null" }),
    score: int("score").default(0).notNull(),
    at: timestamp("at").defaultNow().notNull(),
  },
  t => [
    index("agent_event_rule").on(t.agent, t.rule, t.at),
    index("agent_event_item").on(t.itemId),
  ]
);
export type AgentEventRow = typeof agentEvents.$inferSelect;
