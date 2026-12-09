import {
  boolean,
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
import type { AgentAction } from "../../shared/agents";

/**
 * What the project agents found (shared/agents.ts). One row per agent, rule and subject: a check that finds the same
 * thing again refreshes the row instead of adding one, and a row whose condition has cleared is marked resolved.
 * A row with an action is a proposal: nothing runs until someone with `decidePriv` on the job approves it.
 */
export const agentItems = mysqlTable(
  "agent_items",
  {
    id: id(),
    /** schedule | crew | delivery | drawings | financial | logs */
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
  },
  t => [
    uniqueIndex("agent_item_key").on(t.dedupeKey),
    index("agent_item_status").on(t.status, t.agent),
    index("agent_item_project").on(t.projectId, t.status),
    index("agent_item_decided").on(t.decidedAt),
  ]
);
export type AgentItemRow = typeof agentItems.$inferSelect;
