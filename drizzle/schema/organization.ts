import {
  boolean,
  double,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { id, createdAt, updatedAt, day } from "./columns";

/* ------------------------------------------------------------------ */
/* Users & organization                                                */
/* ------------------------------------------------------------------ */

export const users = mysqlTable("users", {
  id: id(),
  /** Manus OAuth openId; pre-created users get a "local:" placeholder until first sign-in. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  accessType: varchar("accessType", { length: 32 })
    .default("team_member")
    .notNull(),
  title: varchar("title", { length: 128 }),
  phone: varchar("phone", { length: 64 }),
  supervisorId: int("supervisorId"),
  jobRoleId: int("jobRoleId").references(() => jobRoles.id, {
    onDelete: "restrict",
  }),
  costRate: double("costRate"),
  billRate: double("billRate"),
  calendarId: int("calendarId").references(() => calendars.id, {
    onDelete: "restrict",
  }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const settings = mysqlTable("settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: json("value"),
  updatedAt: updatedAt(),
});

export const workspaces = mysqlTable("workspaces", {
  id: id(),
  name: varchar("name", { length: 128 }).notNull(),
  description: text("description"),
  createdAt: createdAt(),
});

export const jobRoles = mysqlTable("job_roles", {
  id: id(),
  name: varchar("name", { length: 128 }).notNull(),
  costRate: double("costRate").default(0).notNull(),
  billRate: double("billRate").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
});

export const calendars = mysqlTable("calendars", {
  id: id(),
  name: varchar("name", { length: 128 }).notNull(),
  /** ISO weekday numbers that are working days: 1 = Monday ... 7 = Sunday. */
  workDays: json("workDays").$type<number[]>().notNull(),
  hoursPerDay: double("hoursPerDay").default(8).notNull(),
  isDefault: boolean("isDefault").default(false).notNull(),
});

export const calendarExceptions = mysqlTable(
  "calendar_exceptions",
  {
    id: id(),
    calendarId: int("calendarId")
      .notNull()
      .references(() => calendars.id, { onDelete: "cascade" }),
    date: day("date").notNull(),
    name: varchar("name", { length: 128 }),
    isWorking: boolean("isWorking").default(false).notNull(),
  },
  t => [index("cal_exc_cal").on(t.calendarId)]
);

export const companies = mysqlTable("companies", {
  id: id(),
  name: varchar("name", { length: 200 }).notNull(),
  /** gc | fabricator | detailer | eor | architect | owner | crane_rental | supplier | other */
  type: varchar("type", { length: 32 }).default("other").notNull(),
  phone: varchar("phone", { length: 64 }),
  email: varchar("email", { length: 320 }),
  address: text("address"),
  notes: text("notes"),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: createdAt(),
});

export const contacts = mysqlTable(
  "contacts",
  {
    id: id(),
    companyId: int("companyId")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 200 }).notNull(),
    title: varchar("title", { length: 128 }),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 64 }),
  },
  t => [index("contacts_company").on(t.companyId)]
);

export const equipment = mysqlTable("equipment", {
  id: id(),
  name: varchar("name", { length: 200 }).notNull(),
  /** crane | lift | welder | forklift | compressor | other */
  type: varchar("type", { length: 32 }).default("crane").notNull(),
  capacity: varchar("capacity", { length: 64 }),
  ownership: varchar("ownership", { length: 16 }).default("rented").notNull(),
  vendorCompanyId: int("vendorCompanyId").references(() => companies.id, {
    onDelete: "restrict",
  }),
  hourlyRate: double("hourlyRate").default(0).notNull(),
  standbyRate: double("standbyRate").default(0).notNull(),
  /** shared/equipmentPricing.ts CHARGE_BASES: hour | day_used | day | week | month | best */
  chargeBasis: varchar("chargeBasis", { length: 16 }).default("hour").notNull(),
  dailyRate: double("dailyRate").default(0).notNull(),
  weeklyRate: double("weeklyRate").default(0).notNull(),
  /** Per 28-day billing cycle. */
  monthlyRate: double("monthlyRate").default(0).notNull(),
  /** Units covered by this line (e.g. 3 radios); multiplies day / week / month charges. */
  quantity: int("quantity").default(1).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
});

/**
 * A named group of field people (e.g. "Raising gang 1") that is assigned to tasks as one unit.
 * Membership is live: a crew assignment counts toward whoever is on the crew when workload is read.
 */
export const crews = mysqlTable(
  "crews",
  {
    id: id(),
    name: varchar("name", { length: 128 }).notNull(),
    /** Optional crew lead (foreman); always one of the members. */
    leadUserId: int("leadUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    createdBy: int("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [uniqueIndex("crews_name_uq").on(t.name)]
);

export const crewMembers = mysqlTable(
  "crew_members",
  {
    id: id(),
    crewId: int("crewId")
      .notNull()
      .references(() => crews.id, { onDelete: "cascade" }),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("crew_members_uq").on(t.crewId, t.userId),
    index("crew_members_user").on(t.userId),
  ]
);

/* ------------------------------------------------------------------ */
/* Security                                                            */
/* ------------------------------------------------------------------ */

export const securityRoles = mysqlTable("security_roles", {
  id: id(),
  key: varchar("key", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 128 }).notNull(),
  description: text("description"),
  isSystem: boolean("isSystem").default(false).notNull(),
});

export const rolePrivileges = mysqlTable(
  "role_privileges",
  {
    id: id(),
    roleId: int("roleId")
      .notNull()
      .references(() => securityRoles.id, { onDelete: "cascade" }),
    privilege: varchar("privilege", { length: 64 }).notNull(),
    effect: varchar("effect", { length: 8 }).default("grant").notNull(),
  },
  t => [uniqueIndex("role_priv_uq").on(t.roleId, t.privilege)]
);

export const roleAssignments = mysqlTable(
  "role_assignments",
  {
    id: id(),
    userId: int("userId").notNull(),
    roleId: int("roleId").notNull(),
    /** global | workspace | project */
    scopeType: varchar("scopeType", { length: 16 }).notNull(),
    scopeId: int("scopeId"),
    createdAt: createdAt(),
  },
  t => [
    index("ra_user").on(t.userId),
    index("ra_scope").on(t.scopeType, t.scopeId),
  ]
);
