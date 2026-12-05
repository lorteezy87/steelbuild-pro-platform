import {
  bigint,
  index,
  int,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { createdAt, day, id, updatedAt } from "./columns";
import { projects } from "./jobs";

/** One person's Procore sign-in. Tokens are sealed; nothing here is readable without the server key. */
export const procoreConnections = mysqlTable(
  "procore_connections",
  {
    id: id(),
    userId: int("userId").notNull(),
    sealedTokens: text("sealedTokens").notNull(),
    procoreLogin: varchar("procoreLogin", { length: 320 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [uniqueIndex("pc_user").on(t.userId)]
);

/** A sign-in that was started and not finished yet. Removed when used; ignored after ten minutes. */
export const procoreOauthStates = mysqlTable(
  "procore_oauth_states",
  {
    id: id(),
    userId: int("userId").notNull(),
    stateHash: varchar("stateHash", { length: 64 }).notNull(),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("pos_state").on(t.stateHash),
    index("pos_user").on(t.userId),
  ]
);

/** Which Procore project a job reads from, and through whose sign-in. */
export const procoreLinks = mysqlTable(
  "procore_links",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    procoreCompanyId: bigint("procoreCompanyId", { mode: "number" }).notNull(),
    procoreCompanyName: varchar("procoreCompanyName", { length: 255 }),
    procoreProjectId: bigint("procoreProjectId", { mode: "number" }).notNull(),
    procoreProjectName: varchar("procoreProjectName", { length: 255 }),
    linkedByUserId: int("linkedByUserId").notNull(),
    lastSyncAt: timestamp("lastSyncAt"),
    lastSyncError: varchar("lastSyncError", { length: 500 }),
    createdAt: createdAt(),
  },
  t => [uniqueIndex("pl_project").on(t.projectId)]
);

/** A read-only copy of one RFI, submittal or drawing from the linked Procore project. */
export const procoreRecords = mysqlTable(
  "procore_records",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    kind: varchar("kind", { length: 16 }).notNull(),
    externalId: varchar("externalId", { length: 32 }).notNull(),
    number: varchar("number", { length: 64 }),
    title: varchar("title", { length: 500 }),
    status: varchar("status", { length: 64 }),
    dueDate: day("dueDate"),
    ballInCourt: varchar("ballInCourt", { length: 255 }),
    revision: varchar("revision", { length: 64 }),
    discipline: varchar("discipline", { length: 128 }),
    externalUpdatedAt: timestamp("externalUpdatedAt"),
    syncedAt: timestamp("syncedAt").notNull(),
  },
  t => [
    uniqueIndex("pr_record").on(t.projectId, t.kind, t.externalId),
    index("pr_project_kind").on(t.projectId, t.kind),
  ]
);
