import {
  index,
  int,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { createdAt, id, updatedAt } from "./columns";
import { projects } from "./jobs";

/**
 * One person's sign-in to an outside service (Microsoft 365, and the services added after it).
 * Tokens are sealed; nothing here is readable without the server key. Procore keeps its own tables.
 */
export const oauthConnections = mysqlTable(
  "oauth_connections",
  {
    id: id(),
    userId: int("userId").notNull(),
    /** A key from server/services/connect/providers.ts, for example "microsoft". */
    provider: varchar("provider", { length: 24 }).notNull(),
    sealedTokens: text("sealedTokens").notNull(),
    /** The account that was signed in, as that service names it (an email address). */
    account: varchar("account", { length: 320 }),
    /** The calendar this app made at that service, where the service cannot find it again by name. */
    externalCalendarId: varchar("externalCalendarId", { length: 255 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [uniqueIndex("oc_user_provider").on(t.userId, t.provider)]
);

/** A sign-in that was started and not finished yet. Removed when used; ignored after ten minutes. */
export const oauthStates = mysqlTable(
  "oauth_states",
  {
    id: id(),
    userId: int("userId").notNull(),
    provider: varchar("provider", { length: 24 }).notNull(),
    stateHash: varchar("stateHash", { length: 64 }).notNull(),
    /** The PKCE verifier for this sign-in, sealed. */
    sealedVerifier: text("sealedVerifier").notNull(),
    createdAt: createdAt(),
  },
  t => [uniqueIndex("os_state").on(t.stateHash), index("os_user").on(t.userId)]
);

/** A job a person keeps on their own outside calendar. */
export const calendarSubscriptions = mysqlTable(
  "calendar_subscriptions",
  {
    id: id(),
    userId: int("userId").notNull(),
    provider: varchar("provider", { length: 24 }).notNull(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    lastSyncAt: timestamp("lastSyncAt"),
    lastSyncError: varchar("lastSyncError", { length: 500 }),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("cs_user_provider_project").on(
      t.userId,
      t.provider,
      t.projectId
    ),
    index("cs_project").on(t.projectId),
  ]
);

/** One calendar entry this app made, so the next sync updates or removes it and never duplicates it. */
export const calendarEvents = mysqlTable(
  "calendar_events",
  {
    id: id(),
    userId: int("userId").notNull(),
    provider: varchar("provider", { length: 24 }).notNull(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    /** "delivery" or "milestone". */
    sourceType: varchar("sourceType", { length: 16 }).notNull(),
    sourceId: int("sourceId").notNull(),
    externalId: varchar("externalId", { length: 255 }).notNull(),
    /** A fingerprint of what was last sent, to skip entries that have not changed. */
    contentHash: varchar("contentHash", { length: 64 }).notNull(),
    updatedAt: updatedAt(),
  },
  t => [
    uniqueIndex("ce_source").on(t.userId, t.provider, t.sourceType, t.sourceId),
    index("ce_project").on(t.projectId),
  ]
);
