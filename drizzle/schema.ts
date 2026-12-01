import {
  type AnyMySqlColumn,
  boolean,
  bigint,
  date,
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
import type { ReleaseGates } from "../shared/release";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const id = () => int("id").autoincrement().primaryKey();
const createdAt = () => timestamp("createdAt").defaultNow().notNull();
const updatedAt = () =>
  timestamp("updatedAt").defaultNow().onUpdateNow().notNull();
const day = (name: string) => date(name, { mode: "string" });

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

/* ------------------------------------------------------------------ */
/* Projects (jobs) & tasks                                             */
/* ------------------------------------------------------------------ */

export const projects = mysqlTable(
  "projects",
  {
    id: id(),
    workspaceId: int("workspaceId"),
    code: varchar("code", { length: 32 }),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    state: varchar("state", { length: 16 }).default("draft").notNull(),
    projectType: varchar("projectType", { length: 64 }),
    priority: varchar("priority", { length: 16 }).default("normal").notNull(),
    managerId: int("managerId"),
    calendarId: int("calendarId").references(() => calendars.id, {
      onDelete: "restrict",
    }),
    startDate: day("startDate"),
    deadline: day("deadline"),
    plannedStart: day("plannedStart"),
    plannedFinish: day("plannedFinish"),
    contractType: varchar("contractType", { length: 16 })
      .default("lump_sum")
      .notNull(),
    contractValue: double("contractValue").default(0).notNull(),
    budget: double("budget").default(0).notNull(),
    totalTons: double("totalTons").default(0).notNull(),
    totalPieces: int("totalPieces").default(0).notNull(),
    retainagePct: double("retainagePct").default(10).notNull(),
    noticeHours: int("noticeHours").default(72).notNull(),
    siteAddress: text("siteAddress"),
    progressMethod: varchar("progressMethod", { length: 16 })
      .default("tonnage")
      .notNull(),
    percentComplete: double("percentComplete").default(0).notNull(),
    projectedFinish: day("projectedFinish"),
    projectedCost: double("projectedCost"),
    scheduleHealth: varchar("scheduleHealth", { length: 16 })
      .default("not_active")
      .notNull(),
    costHealth: varchar("costHealth", { length: 16 })
      .default("not_active")
      .notNull(),
    plannedValue: double("plannedValue").default(0).notNull(),
    earnedValue: double("earnedValue").default(0).notNull(),
    actualCost: double("actualCost").default(0).notNull(),
    lastForecastAt: timestamp("lastForecastAt"),
    activeBaselineId: int("activeBaselineId").references(
      (): AnyMySqlColumn => baselines.id,
      {
        onDelete: "set null",
      }
    ),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("projects_ws").on(t.workspaceId)]
);

export const projectCompanies = mysqlTable(
  "project_companies",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    companyId: int("companyId")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    /** gc | fabricator | detailer | eor | architect | owner */
    role: varchar("role", { length: 32 }).notNull(),
  },
  t => [index("pc_project").on(t.projectId)]
);

export const tasks = mysqlTable(
  "tasks",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    parentId: int("parentId").references((): AnyMySqlColumn => tasks.id, {
      onDelete: "cascade",
    }),
    sortOrder: int("sortOrder").default(0).notNull(),
    wbs: varchar("wbs", { length: 64 }),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    /** task | milestone | sequence */
    kind: varchar("kind", { length: 16 }).default("task").notNull(),
    isSummary: boolean("isSummary").default(false).notNull(),
    status: varchar("status", { length: 16 }).default("not_started").notNull(),
    priority: varchar("priority", { length: 16 }).default("normal").notNull(),
    schedulingMode: varchar("schedulingMode", { length: 8 })
      .default("auto")
      .notNull(),
    constraintType: varchar("constraintType", { length: 8 })
      .default("asap")
      .notNull(),
    constraintDate: day("constraintDate"),
    startDate: day("startDate"),
    finishDate: day("finishDate"),
    durationDays: double("durationDays").default(1).notNull(),
    effortHours: double("effortHours").default(0).notNull(),
    percentComplete: double("percentComplete").default(0).notNull(),
    actualStart: day("actualStart"),
    actualFinish: day("actualFinish"),
    budgetCost: double("budgetCost").default(0).notNull(),
    location: varchar("location", { length: 128 }),
    plannedTons: double("plannedTons").default(0).notNull(),
    plannedPieces: int("plannedPieces").default(0).notNull(),
    erectedTons: double("erectedTons").default(0).notNull(),
    erectedPieces: int("erectedPieces").default(0).notNull(),
    totalFloat: double("totalFloat"),
    isCritical: boolean("isCritical").default(false).notNull(),
    constraintViolated: boolean("constraintViolated").default(false).notNull(),
    /** What set the scheduled start: "pred:<id>:<type>:<lag>", "gate:<recordId>", "snet", "mso", "mfo", "actual", "manual", "start". Written by the scheduler. */
    driver: varchar("driver", { length: 48 }),
    /** Dates not known yet: the task is left out of the schedule and shows TBD until a date is typed. */
    datesTbd: boolean("datesTbd").default(false).notNull(),
    projectedFinish: day("projectedFinish"),
    scheduleHealth: varchar("scheduleHealth", { length: 16 })
      .default("future")
      .notNull(),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("tasks_project").on(t.projectId),
    index("tasks_parent").on(t.parentId),
  ]
);

export const taskDependencies = mysqlTable(
  "task_dependencies",
  {
    id: id(),
    predecessorId: int("predecessorId")
      .notNull()
      .references(() => tasks.id, {
        onDelete: "cascade",
      }),
    successorId: int("successorId")
      .notNull()
      .references(() => tasks.id, {
        onDelete: "cascade",
      }),
    /** FS | SS | FF | SF */
    type: varchar("type", { length: 2 }).default("FS").notNull(),
    lagDays: double("lagDays").default(0).notNull(),
  },
  t => [
    uniqueIndex("dep_uq").on(t.predecessorId, t.successorId),
    index("dep_succ").on(t.successorId),
  ]
);

export const taskAssignments = mysqlTable(
  "task_assignments",
  {
    id: id(),
    taskId: int("taskId")
      .notNull()
      .references(() => tasks.id, {
        onDelete: "cascade",
      }),
    userId: int("userId"),
    jobRoleId: int("jobRoleId").references(() => jobRoles.id, {
      onDelete: "restrict",
    }),
    equipmentId: int("equipmentId").references(() => equipment.id, {
      onDelete: "restrict",
    }),
    /** A company from the directory (GC, fabricator, another trade) that carries this task. Adds no crew effort. */
    companyId: int("companyId").references(() => companies.id, {
      onDelete: "restrict",
    }),
    allocationPct: double("allocationPct").default(100).notNull(),
  },
  t => [
    index("ta_task").on(t.taskId),
    index("ta_user").on(t.userId),
    index("ta_company").on(t.companyId),
  ]
);

export const checklistItems = mysqlTable(
  "checklist_items",
  {
    id: id(),
    taskId: int("taskId")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    text: varchar("text", { length: 500 }).notNull(),
    done: boolean("done").default(false).notNull(),
    sortOrder: int("sortOrder").default(0).notNull(),
  },
  t => [index("cl_task").on(t.taskId)]
);

export type BaselineTaskSnapshot = {
  taskId: number;
  name: string;
  /** Optional for older JSON snapshots. */
  kind?: string;
  isSummary?: boolean;
  startDate: string | null;
  finishDate: string | null;
  durationDays: number;
  effortHours: number;
  budgetCost: number;
  plannedTons: number;
};

export const baselines = mysqlTable(
  "baselines",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    name: varchar("name", { length: 128 }).notNull(),
    plannedStart: day("plannedStart"),
    plannedFinish: day("plannedFinish"),
    budget: double("budget").default(0).notNull(),
    taskData: json("taskData").$type<BaselineTaskSnapshot[]>().notNull(),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
  },
  t => [index("bl_project").on(t.projectId)]
);

export const projectSnapshots = mysqlTable(
  "project_snapshots",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    snapDate: day("snapDate").notNull(),
    percentComplete: double("percentComplete").default(0).notNull(),
    plannedValue: double("plannedValue").default(0).notNull(),
    earnedValue: double("earnedValue").default(0).notNull(),
    actualCost: double("actualCost").default(0).notNull(),
    erectedTons: double("erectedTons").default(0).notNull(),
    plannedTons: double("plannedTons").default(0).notNull(),
  },
  t => [uniqueIndex("snap_uq").on(t.projectId, t.snapDate)]
);

/* ------------------------------------------------------------------ */
/* Field: deliveries & daily reports                                   */
/* ------------------------------------------------------------------ */

export const deliveries = mysqlTable(
  "deliveries",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    sequenceTaskId: int("sequenceTaskId").references(() => tasks.id, {
      onDelete: "set null",
    }),
    loadNumber: varchar("loadNumber", { length: 32 }).notNull(),
    description: varchar("description", { length: 500 }),
    fabricatorCompanyId: int("fabricatorCompanyId").references(
      () => companies.id,
      { onDelete: "restrict" }
    ),
    needDate: day("needDate"),
    promisedDate: day("promisedDate"),
    shippedDate: day("shippedDate"),
    receivedDate: day("receivedDate"),
    tons: double("tons").default(0).notNull(),
    pieces: int("pieces").default(0).notNull(),
    ticketNumber: varchar("ticketNumber", { length: 64 }),
    /** scheduled | shipped | received | received_short | damaged */
    status: varchar("status", { length: 16 }).default("scheduled").notNull(),
    shortageNotes: text("shortageNotes"),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("del_project").on(t.projectId)]
);

export const dailyReports = mysqlTable(
  "daily_reports",
  {
    id: id(),
    /** Optimistic concurrency token for offline report synchronization. */
    revision: int("revision").default(1).notNull(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    reportDate: day("reportDate").notNull(),
    foremanId: int("foremanId"),
    weather: varchar("weather", { length: 128 }),
    temperature: varchar("temperature", { length: 32 }),
    workPerformed: text("workPerformed"),
    safetyNotes: text("safetyNotes"),
    delayNotes: text("delayNotes"),
    /** draft | submitted | approved | rejected */
    status: varchar("status", { length: 16 }).default("draft").notNull(),
    approvedBy: int("approvedBy"),
    approvedAt: timestamp("approvedAt"),
    rejectReason: text("rejectReason"),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("dr_project").on(t.projectId, t.reportDate),
    // Reports by date across all jobs (the operator's usage report).
    index("dr_date").on(t.reportDate, t.status),
  ]
);

export const dailyReportCrew = mysqlTable(
  "daily_report_crew",
  {
    id: id(),
    reportId: int("reportId")
      .notNull()
      .references(() => dailyReports.id, {
        onDelete: "cascade",
      }),
    userId: int("userId"),
    workerName: varchar("workerName", { length: 200 }),
    jobRoleId: int("jobRoleId").references(() => jobRoles.id, {
      onDelete: "restrict",
    }),
    taskId: int("taskId").references(() => tasks.id, {
      onDelete: "set null",
    }),
    stHours: double("stHours").default(0).notNull(),
    otHours: double("otHours").default(0).notNull(),
  },
  t => [index("drc_report").on(t.reportId)]
);

export const dailyReportEquipment = mysqlTable(
  "daily_report_equipment",
  {
    id: id(),
    reportId: int("reportId")
      .notNull()
      .references(() => dailyReports.id, {
        onDelete: "cascade",
      }),
    equipmentId: int("equipmentId")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    operatingHours: double("operatingHours").default(0).notNull(),
    standbyHours: double("standbyHours").default(0).notNull(),
    cost: double("cost").default(0).notNull(),
  },
  t => [index("dre_report").on(t.reportId)]
);

export const dailyReportProgress = mysqlTable(
  "daily_report_progress",
  {
    id: id(),
    reportId: int("reportId")
      .notNull()
      .references(() => dailyReports.id, {
        onDelete: "cascade",
      }),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    taskId: int("taskId")
      .notNull()
      .references(() => tasks.id, {
        onDelete: "restrict",
      }),
    reportDate: day("reportDate").notNull(),
    tons: double("tons").default(0).notNull(),
    pieces: int("pieces").default(0).notNull(),
    note: varchar("note", { length: 500 }),
    productionEventId: int("productionEventId").references(
      () => productionEvents.id,
      {
        onDelete: "restrict",
      }
    ),
    posted: boolean("posted").default(false).notNull(),
  },
  t => [
    index("drp_report").on(t.reportId),
    index("drp_task").on(t.taskId),
    uniqueIndex("drp_production_event").on(t.productionEventId),
  ]
);

/* ------------------------------------------------------------------ */
/* Time & expenses                                                     */
/* ------------------------------------------------------------------ */

export const timeCodes = mysqlTable("time_codes", {
  id: id(),
  name: varchar("name", { length: 128 }).notNull(),
  billable: boolean("billable").default(true).notNull(),
  multiplier: double("multiplier").default(1).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
});

export const timeEntries = mysqlTable(
  "time_entries",
  {
    id: id(),
    userId: int("userId").notNull(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    taskId: int("taskId").references(() => tasks.id, {
      onDelete: "restrict",
    }),
    wfItemId: int("wfItemId"),
    timeCodeId: int("timeCodeId").references(() => timeCodes.id, {
      onDelete: "restrict",
    }),
    entryDate: day("entryDate").notNull(),
    hours: double("hours").notNull(),
    notes: varchar("notes", { length: 500 }),
    /** saved | submitted | approved | rejected | invoiced */
    state: varchar("state", { length: 16 }).default("saved").notNull(),
    /** timesheet | daily_report | api */
    source: varchar("source", { length: 16 }).default("timesheet").notNull(),
    sourceId: int("sourceId"),
    costAmount: double("costAmount").default(0).notNull(),
    billAmount: double("billAmount").default(0).notNull(),
    approvedBy: int("approvedBy"),
    /** Distinct approvers who approved the current submission. */
    approvals: json("approvals")
      .$type<number[]>()
      .$defaultFn(() => []),
    approvedAt: timestamp("approvedAt"),
    rejectReason: varchar("rejectReason", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("te_user_date").on(t.userId, t.entryDate),
    index("te_project").on(t.projectId),
  ]
);

/**
 * Every change made to a time entry from the crew hours screen or a personal timesheet: who changed
 * what, when, and the hours before and after. Rows are only ever added.
 *
 * The worker, job and code names are copied in, and the id columns carry no foreign keys, on
 * purpose: the record has to read the same after a person, job or entry is later removed.
 */
export const timeEntryHistory = mysqlTable(
  "time_entry_history",
  {
    id: id(),
    /** One save. Every row written by the same Save shares it. */
    batchId: varchar("batchId", { length: 32 }).notNull(),
    /** create | update | delete */
    action: varchar("action", { length: 8 }).notNull(),
    /** crew | timesheet */
    source: varchar("source", { length: 16 }).notNull(),
    entryId: int("entryId").notNull(),
    actorId: int("actorId").notNull(),
    actorName: varchar("actorName", { length: 200 }).notNull(),
    workerId: int("workerId").notNull(),
    workerName: varchar("workerName", { length: 200 }).notNull(),
    projectId: int("projectId").notNull(),
    projectLabel: varchar("projectLabel", { length: 300 }).notNull(),
    timeCodeId: int("timeCodeId"),
    timeCodeName: varchar("timeCodeName", { length: 128 }),
    entryDate: day("entryDate").notNull(),
    /** Null on create. */
    hoursBefore: double("hoursBefore"),
    /** Null on delete. */
    hoursAfter: double("hoursAfter"),
    createdAt: createdAt(),
  },
  t => [
    index("teh_date").on(t.entryDate),
    index("teh_worker").on(t.workerId, t.entryDate),
    index("teh_project").on(t.projectId, t.entryDate),
    index("teh_created").on(t.createdAt),
  ]
);

/**
 * Crew hours: who is on which job for a week, whether or not any hours are typed yet. This is what
 * keeps a worker assigned to a job on the crew hours screen between visits.
 */
export const crewRoster = mysqlTable(
  "crew_roster",
  {
    id: id(),
    /** First day of the week, as the crew hours screen sends it. */
    weekStart: day("weekStart").notNull(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdBy: int("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("crw_uq").on(t.weekStart, t.userId, t.projectId),
    index("crw_project").on(t.projectId, t.weekStart),
  ]
);

/** Manpower look-ahead: how many field workers a job needs on a day. One row per job per day. */
export const manpowerNeeds = mysqlTable(
  "manpower_needs",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: day("day").notNull(),
    headcount: int("headcount").notNull(),
    updatedBy: int("updatedBy").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: updatedAt(),
  },
  t => [
    uniqueIndex("mpn_uq").on(t.projectId, t.day),
    index("mpn_day").on(t.day),
  ]
);

/** Manpower look-ahead: a person who is not available on a day (time off, training, injury). */
export const manpowerOut = mysqlTable(
  "manpower_out",
  {
    id: id(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: day("day").notNull(),
    reason: varchar("reason", { length: 120 }),
    createdBy: int("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  t => [uniqueIndex("mpo_uq").on(t.userId, t.day), index("mpo_day").on(t.day)]
);

export const expenseCodes = mysqlTable("expense_codes", {
  id: id(),
  name: varchar("name", { length: 128 }).notNull(),
  billable: boolean("billable").default(true).notNull(),
  costable: boolean("costable").default(true).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
});

export const expenses = mysqlTable(
  "expenses",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    userId: int("userId").notNull(),
    expenseCodeId: int("expenseCodeId").references(() => expenseCodes.id, {
      onDelete: "restrict",
    }),
    expenseDate: day("expenseDate").notNull(),
    description: varchar("description", { length: 500 }),
    vendor: varchar("vendor", { length: 200 }),
    amount: double("amount").notNull(),
    billable: boolean("billable").default(true).notNull(),
    costable: boolean("costable").default(true).notNull(),
    state: varchar("state", { length: 16 }).default("saved").notNull(),
    receiptUrl: varchar("receiptUrl", { length: 1000 }),
    approvedBy: int("approvedBy"),
    approvedAt: timestamp("approvedAt"),
    rejectReason: varchar("rejectReason", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("exp_project").on(t.projectId), index("exp_user").on(t.userId)]
);

/* ------------------------------------------------------------------ */
/* Workflow apps (logs)                                                */
/* ------------------------------------------------------------------ */

export const wfApps = mysqlTable("wf_apps", {
  id: id(),
  key: varchar("key", { length: 48 }).notNull().unique(),
  name: varchar("name", { length: 128 }).notNull(),
  pluralName: varchar("pluralName", { length: 128 }).notNull(),
  description: text("description"),
  numberPrefix: varchar("numberPrefix", { length: 12 }).notNull(),
  color: varchar("color", { length: 16 }).default("#E8590C").notNull(),
  icon: varchar("icon", { length: 32 }).default("file-text").notNull(),
  /** project = item belongs to a job; global = not tied to a job (e.g. bid pipeline) */
  scope: varchar("scope", { length: 16 }).default("project").notNull(),
  allowTimeLogging: boolean("allowTimeLogging").default(false).notNull(),
  scoreFormula: text("scoreFormula"),
  dueDateLabel: varchar("dueDateLabel", { length: 64 })
    .default("Due Date")
    .notNull(),
  config: json("config").$type<WfAppConfig>(),
  sortOrder: int("sortOrder").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: createdAt(),
});

export type WfAppConfig = {
  /** Custom field key whose value is mirrored to item.costImpact. */
  costField?: string;
  /** Custom field key holding the approved amount (change orders). */
  approvedField?: string;
  /** Custom field key mirrored to item.scheduleImpactDays. */
  scheduleField?: string;
  /** State names in which "Convert to Job" is offered (bid pipeline). */
  convertStates?: string[];
  convertToStateName?: string;
};

export const wfStates = mysqlTable(
  "wf_states",
  {
    id: id(),
    appId: int("appId")
      .notNull()
      .references(() => wfApps.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 64 }).notNull(),
    /** start | active | end */
    category: varchar("category", { length: 8 }).default("active").notNull(),
    color: varchar("color", { length: 16 }).default("#6B7280").notNull(),
    sortOrder: int("sortOrder").default(0).notNull(),
  },
  t => [index("wfs_app").on(t.appId)]
);

export const wfTransitions = mysqlTable(
  "wf_transitions",
  {
    id: id(),
    appId: int("appId")
      .notNull()
      .references(() => wfApps.id, { onDelete: "cascade" }),
    fromStateId: int("fromStateId").notNull(),
    toStateId: int("toStateId").notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    userAllowed: boolean("userAllowed").default(true).notNull(),
  },
  t => [index("wft_app").on(t.appId)]
);

export const wfSlaPolicies = mysqlTable(
  "wf_sla_policies",
  {
    id: id(),
    appId: int("appId")
      .notNull()
      .references(() => wfApps.id, { onDelete: "cascade" }),
    stateId: int("stateId").notNull(),
    /** null = any priority */
    priority: varchar("priority", { length: 16 }),
    /** fixed | project_notice | due_date */
    source: varchar("source", { length: 16 }).default("fixed").notNull(),
    hours: double("hours").default(24).notNull(),
    /** mark_delayed | transition */
    action: varchar("action", { length: 16 }).default("mark_delayed").notNull(),
    toStateId: int("toStateId"),
    atRiskPct: double("atRiskPct").default(75).notNull(),
  },
  t => [index("wfp_app").on(t.appId)]
);

export const wfItems = mysqlTable(
  "wf_items",
  {
    id: id(),
    appId: int("appId").notNull(),
    projectId: int("projectId"),
    number: int("number").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    stateId: int("stateId").notNull(),
    priority: varchar("priority", { length: 16 }).default("normal").notNull(),
    assigneeId: int("assigneeId"),
    requestorId: int("requestorId"),
    responsibleParty: varchar("responsibleParty", { length: 32 }),
    dueDate: day("dueDate"),
    stateEnteredAt: timestamp("stateEnteredAt").defaultNow().notNull(),
    slaDueAt: timestamp("slaDueAt"),
    slaAtRiskAt: timestamp("slaAtRiskAt"),
    /** ok | at_risk | delayed */
    slaStatus: varchar("slaStatus", { length: 16 }).default("ok").notNull(),
    costImpact: double("costImpact").default(0).notNull(),
    scheduleImpactDays: double("scheduleImpactDays").default(0).notNull(),
    linkedTaskId: int("linkedTaskId").references(() => tasks.id, {
      onDelete: "set null",
    }),
    linkedDeliveryId: int("linkedDeliveryId"),
    score: double("score"),
    closedAt: timestamp("closedAt"),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("wfi_app_project").on(t.appId, t.projectId),
    index("wfi_assignee").on(t.assigneeId),
  ]
);

export const wfEvents = mysqlTable(
  "wf_events",
  {
    id: id(),
    itemId: int("itemId").notNull(),
    fromStateId: int("fromStateId"),
    toStateId: int("toStateId"),
    userId: int("userId"),
    comment: text("comment"),
    isAuto: boolean("isAuto").default(false).notNull(),
    createdAt: createdAt(),
  },
  t => [index("wfe_item").on(t.itemId)]
);

/* ------------------------------------------------------------------ */
/* Custom fields                                                       */
/* ------------------------------------------------------------------ */

export type FieldOption = { value: string; label: string; color?: string };
export type ColorRule = {
  op: "lt" | "lte" | "gt" | "gte" | "eq";
  value: number | string;
  color: string;
};

export const customFieldDefs = mysqlTable(
  "custom_field_defs",
  {
    id: id(),
    /** project | task | user | company | app:<appKey> */
    entityType: varchar("entityType", { length: 64 }).notNull(),
    key: varchar("key", { length: 64 }).notNull(),
    label: varchar("label", { length: 128 }).notNull(),
    /** text | richtext | number | decimal | currency | date | select | multiselect | formula | boolean | user */
    fieldType: varchar("fieldType", { length: 16 }).notNull(),
    options: json("options").$type<FieldOption[]>(),
    formula: text("formula"),
    required: boolean("required").default(false).notNull(),
    isFinancial: boolean("isFinancial").default(false).notNull(),
    /** none | sum | avg | min | max (tasks only) */
    rollup: varchar("rollup", { length: 8 }).default("none").notNull(),
    colorRules: json("colorRules").$type<ColorRule[]>(),
    projectType: varchar("projectType", { length: 64 }),
    helpText: varchar("helpText", { length: 500 }),
    showInList: boolean("showInList").default(false).notNull(),
    sortOrder: int("sortOrder").default(0).notNull(),
    isActive: boolean("isActive").default(true).notNull(),
  },
  t => [uniqueIndex("cfd_uq").on(t.entityType, t.key)]
);

export const customFieldValues = mysqlTable(
  "custom_field_values",
  {
    id: id(),
    defId: int("defId")
      .notNull()
      .references(() => customFieldDefs.id, { onDelete: "cascade" }),
    entityType: varchar("entityType", { length: 64 }).notNull(),
    entityId: int("entityId").notNull(),
    value: json("value"),
    numValue: double("numValue"),
    textValue: varchar("textValue", { length: 500 }),
  },
  t => [
    uniqueIndex("cfv_uq").on(t.defId, t.entityId),
    index("cfv_entity").on(t.entityType, t.entityId),
  ]
);

/* ------------------------------------------------------------------ */
/* Reports & dashboards                                                */
/* ------------------------------------------------------------------ */

export type ReportConfig = {
  source: string;
  appKey?: string;
  columns: string[];
  filters: { field: string; op: string; value: unknown }[];
  groupBy?: string;
  sort?: { field: string; dir: "asc" | "desc" }[];
  output: "table" | "bar" | "line" | "pie" | "kpi" | "stacked" | "pivot";
  metric?: { field?: string; agg: "count" | "sum" | "avg" | "min" | "max" };
  dateBucket?: "day" | "week" | "month";
  cumulative?: boolean;
  limit?: number;
  /** Second dimension for stacked bars and pivot columns. */
  seriesBy?: string;
  /** Table output: show group subtotals and a grand total. */
  subtotals?: boolean;
  /** KPI output: target value and threshold behaviour. */
  kpi?: { target?: number; higherIsBetter?: boolean; amberPct?: number };
  /** Run-time parameters prompted when the report is run. */
  params?: { askJob?: boolean; askRange?: boolean; dateField?: string };
  /** Library template key this report was created from. */
  templateKey?: string;
};

export const reports = mysqlTable("reports", {
  id: id(),
  name: varchar("name", { length: 200 }).notNull(),
  description: text("description"),
  config: json("config").$type<ReportConfig>().notNull(),
  ownerId: int("ownerId").notNull(),
  isShared: boolean("isShared").default(false).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const reportStars = mysqlTable(
  "report_stars",
  {
    id: id(),
    reportId: int("reportId").notNull(),
    userId: int("userId").notNull(),
  },
  t => [uniqueIndex("rs_uq").on(t.reportId, t.userId)]
);

/**
 * Dashboard widget. `type` defaults to "report", so widgets saved before
 * 2026-11-07 ({ reportId, size, title }) keep working unchanged.
 */
export type DashboardWidget = {
  id?: string;
  type?: "report" | "kpi" | "builtin" | "note";
  reportId?: number;
  size: "sm" | "md" | "lg" | "full";
  title?: string;
  /** builtin: { key }; kpi: { reportId | measure, target… }; note: { text } */
  config?: Record<string, unknown>;
};

/** Filters applied to every widget on a dashboard. */
export type DashboardFilters = {
  projectIds?: number[];
  workspaceId?: number;
  range?: { preset?: string; from?: string; to?: string };
};

export const dashboards = mysqlTable("dashboards", {
  id: id(),
  name: varchar("name", { length: 200 }).notNull(),
  ownerId: int("ownerId").notNull(),
  isShared: boolean("isShared").default(false).notNull(),
  widgets: json("widgets").$type<DashboardWidget[]>().notNull(),
  description: text("description"),
  filters: json("filters").$type<DashboardFilters>(),
  /** When shared and set, only holders of one of these security roles (or admins) see it. */
  shareRoleIds: json("shareRoleIds").$type<number[]>(),
  templateKey: varchar("templateKey", { length: 64 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Collaboration                                                       */
/* ------------------------------------------------------------------ */

export const comments = mysqlTable(
  "comments",
  {
    id: id(),
    entityType: varchar("entityType", { length: 32 }).notNull(),
    entityId: int("entityId").notNull(),
    projectId: int("projectId"),
    userId: int("userId").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  t => [index("cm_entity").on(t.entityType, t.entityId)]
);

export const followers = mysqlTable(
  "followers",
  {
    id: id(),
    entityType: varchar("entityType", { length: 32 }).notNull(),
    entityId: int("entityId").notNull(),
    userId: int("userId").notNull(),
  },
  t => [uniqueIndex("fl_uq").on(t.entityType, t.entityId, t.userId)]
);

export const notifications = mysqlTable(
  "notifications",
  {
    id: id(),
    userId: int("userId").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    body: text("body"),
    link: varchar("link", { length: 500 }),
    isRead: boolean("isRead").default(false).notNull(),
    createdAt: createdAt(),
  },
  t => [index("nt_user").on(t.userId, t.isRead)]
);

export const activities = mysqlTable(
  "activities",
  {
    id: id(),
    projectId: int("projectId"),
    entityType: varchar("entityType", { length: 32 }).notNull(),
    entityId: int("entityId").notNull(),
    userId: int("userId"),
    action: varchar("action", { length: 32 }).notNull(),
    summary: varchar("summary", { length: 500 }).notNull(),
    createdAt: createdAt(),
  },
  t => [
    index("act_project").on(t.projectId, t.createdAt),
    // Company-wide activity by date (the operator's usage report).
    index("act_created").on(t.createdAt, t.userId),
  ]
);

export const documents = mysqlTable(
  "documents",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    entityType: varchar("entityType", { length: 32 }),
    entityId: int("entityId"),
    name: varchar("name", { length: 255 }).notNull(),
    category: varchar("category", { length: 32 }).default("other").notNull(),
    sheetNumber: varchar("sheetNumber", { length: 64 }),
    currentRevision: varchar("currentRevision", { length: 16 }),
    isDeleted: boolean("isDeleted").default(false).notNull(),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("doc_project").on(t.projectId)]
);

export const documentVersions = mysqlTable(
  "document_versions",
  {
    id: id(),
    documentId: int("documentId")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    revision: varchar("revision", { length: 16 }).notNull(),
    fileKey: varchar("fileKey", { length: 500 }).notNull(),
    url: varchar("url", { length: 1000 }).notNull(),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    size: int("size").default(0).notNull(),
    mimeType: varchar("mimeType", { length: 128 }),
    notes: varchar("notes", { length: 500 }),
    uploadedBy: int("uploadedBy"),
    uploadedAt: createdAt(),
  },
  t => [index("dv_doc").on(t.documentId)]
);

/* ------------------------------------------------------------------ */
/* Drawing register (sets, sheets, revisions, set issues)              */
/* Rules live in shared/drawings.ts.                                   */
/* ------------------------------------------------------------------ */

export const drawingSets = mysqlTable(
  "drawing_sets",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    number: varchar("number", { length: 32 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    /** erection | shop | contract | field | other */
    kind: varchar("kind", { length: 16 }).default("erection").notNull(),
    description: text("description"),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [uniqueIndex("dset_project_number").on(t.projectId, t.number)]
);
export type DrawingSet = typeof drawingSets.$inferSelect;

export const drawingSheets = mysqlTable(
  "drawing_sheets",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    setId: int("setId"),
    sheetNumber: varchar("sheetNumber", { length: 64 }).notNull(),
    /** normSheet(sheetNumber): one sheet per number per job however its dashes and spaces are typed. */
    sheetKey: varchar("sheetKey", { length: 64 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    /** Erection sequence (task of kind "sequence") the sheet belongs to. */
    sequenceTaskId: int("sequenceTaskId").references(() => tasks.id, {
      onDelete: "set null",
    }),
    /** DET | REV | RR | HOLD | REL */
    status: varchar("status", { length: 8 }).default("DET").notNull(),
    /** Status to return to when the hold is lifted. */
    holdFrom: varchar("holdFrom", { length: 8 }),
    holdReason: varchar("holdReason", { length: 500 }),
    /** RFI (log item) that keeps this sheet on hold until it is closed. */
    holdRfiId: int("holdRfiId"),
    ballInCourt: varchar("ballInCourt", { length: 32 })
      .default("Detailer")
      .notNull(),
    sentDate: day("sentDate"),
    returnedDate: day("returnedDate"),
    /** Number of the issued revision (null until one is issued). */
    currentRev: int("currentRev"),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    uniqueIndex("dsh_project_key").on(t.projectId, t.sheetKey),
    index("dsh_set").on(t.setId),
  ]
);
export type DrawingSheet = typeof drawingSheets.$inferSelect;

export const drawingRevisions = mysqlTable(
  "drawing_revisions",
  {
    id: id(),
    sheetId: int("sheetId")
      .notNull()
      .references(() => drawingSheets.id, { onDelete: "cascade" }),
    number: int("number").notNull(),
    /** draft | checked | issued | superseded */
    state: varchar("state", { length: 12 }).default("draft").notNull(),
    notes: varchar("notes", { length: 500 }),
    fileKey: varchar("fileKey", { length: 500 }),
    url: varchar("url", { length: 1000 }),
    fileName: varchar("fileName", { length: 255 }),
    size: int("size"),
    mimeType: varchar("mimeType", { length: 128 }),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    checkedBy: int("checkedBy"),
    checkedAt: timestamp("checkedAt"),
    issuedBy: int("issuedBy"),
    issuedAt: day("issuedAt"),
    /** Page image (JPEG) shown as the preview and used when the revision has no PDF. */
    previewKey: varchar("previewKey", { length: 500 }),
    previewUrl: varchar("previewUrl", { length: 1000 }),
    /** What the revision is (from the revision block or typed), and its date on the drawing. */
    description: varchar("description", { length: 600 }),
    revDate: day("revDate"),
    /** Where it came from: "Read from Set A.pdf p3". */
    source: varchar("source", { length: 300 }),
    /** How its title block was read: pdf (the PDF's text) | ai | hand */
    readVia: varchar("readVia", { length: 8 }),
  },
  t => [uniqueIndex("drev_sheet_number").on(t.sheetId, t.number)]
);
export type DrawingRevision = typeof drawingRevisions.$inferSelect;

export const drawingSetIssues = mysqlTable(
  "drawing_set_issues",
  {
    id: id(),
    setId: int("setId").notNull(),
    projectId: int("projectId").notNull(),
    number: int("number").notNull(),
    purpose: varchar("purpose", { length: 32 }).notNull(),
    issueDate: day("issueDate").notNull(),
    note: varchar("note", { length: 1000 }),
    /** Snapshot of what went out: [{ sheetId, sheet, rev, title, status, fileUrl }] */
    sheets: json("sheets")
      .$type<
        {
          sheetId: number;
          sheet: string;
          rev: number;
          title: string;
          status: string;
          fileUrl?: string | null;
        }[]
      >()
      .notNull(),
    /** Sheets left out and why: [{ sheet, why }] */
    skipped: json("skipped")
      .$type<{ sheet: string; why: string }[]>()
      .notNull(),
    issuedBy: int("issuedBy"),
    createdAt: createdAt(),
  },
  t => [uniqueIndex("dsi_set_number").on(t.setId, t.number)]
);
export type DrawingSetIssue = typeof drawingSetIssues.$inferSelect;

/** The three title-block boxes (sheet no., title, revision) per job, as fractions of the page. */
export type TbRect = { x: number; y: number; w: number; h: number };
export const drawingTitleBlocks = mysqlTable("drawing_title_blocks", {
  projectId: int("projectId").primaryKey(),
  boxes: json("boxes")
    .$type<{ sheet: TbRect; title: TbRect; rev: TbRect }>()
    .notNull(),
  updatedBy: int("updatedBy"),
  updatedAt: updatedAt(),
});

/**
 * Markups on a sheet: one row per markup, on a revision and page. kind: note | cloud | rect | arrow | pen | text |
 * highlight | length | area | count. points: [[x, y], …] as fractions of the page (0–1).
 */
export const drawingMarks = mysqlTable(
  "drawing_marks",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    sheetId: int("sheetId")
      .notNull()
      .references(() => drawingSheets.id, { onDelete: "cascade" }),
    rev: int("rev").notNull(),
    page: int("page").default(1).notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    points: json("points").$type<[number, number][]>().notNull(),
    color: varchar("color", { length: 16 }).default("#E8590C").notNull(),
    note: varchar("note", { length: 500 }),
    /** Note number shown on the drawing (N1, N2, …). */
    label: varchar("label", { length: 12 }),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("dmk_sheet").on(t.sheetId, t.rev)]
);
export type DrawingMark = typeof drawingMarks.$inferSelect;

/** A page's scale: feet across the full page width (from a printed scale or a known length). */
export const drawingScales = mysqlTable(
  "drawing_scales",
  {
    id: id(),
    sheetId: int("sheetId")
      .notNull()
      .references(() => drawingSheets.id, { onDelete: "cascade" }),
    rev: int("rev").notNull(),
    page: int("page").default(1).notNull(),
    feetPerWidth: double("feetPerWidth").notNull(),
    label: varchar("label", { length: 60 }),
    createdBy: int("createdBy"),
    updatedAt: updatedAt(),
  },
  t => [uniqueIndex("dsc_sheet_rev_page").on(t.sheetId, t.rev, t.page)]
);

/**
 * Framing read from a sheet revision page (the model reader): pieces, grids, columns, labels it couldn't place,
 * level and top of steel. data holds the read as the reader and review produce it (validated on save).
 */
export const modelReads = mysqlTable(
  "model_reads",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    sheetId: int("sheetId").notNull(),
    rev: int("rev").notNull(),
    page: int("page").default(1).notNull(),
    readerVersion: int("readerVersion").default(0).notNull(),
    data: json("data").$type<Record<string, unknown>>().notNull(),
    /** Bumped on every save; a save that names an older version is refused (two reviewers at once). */
    version: int("version").default(1).notNull(),
    readBy: int("readBy"),
    readAt: timestamp("readAt").defaultNow().notNull(),
    updatedBy: int("updatedBy"),
    updatedAt: updatedAt(),
  },
  t => [
    uniqueIndex("mrd_sheet_rev_page").on(t.sheetId, t.rev, t.page),
    index("mrd_project").on(t.projectId),
  ]
);
export type ModelRead = typeof modelReads.$inferSelect;

/** Per-job model settings: lift allowance %, base elevation, joist weights, levels. */
export const modelJobs = mysqlTable("model_jobs", {
  projectId: int("projectId").primaryKey(),
  data: json("data").$type<Record<string, unknown>>().notNull(),
  version: int("version").default(1).notNull(),
  updatedBy: int("updatedBy"),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Integration                                                         */
/* ------------------------------------------------------------------ */

export const apiTokens = mysqlTable(
  "api_tokens",
  {
    id: id(),
    userId: int("userId").notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    tokenHash: varchar("tokenHash", { length: 128 }).notNull().unique(),
    last4: varchar("last4", { length: 8 }).notNull(),
    windowStart: timestamp("windowStart"),
    windowCount: int("windowCount").default(0).notNull(),
    lastUsedAt: timestamp("lastUsedAt"),
    createdAt: createdAt(),
  },
  t => [index("tok_user").on(t.userId)]
);

export const webhooks = mysqlTable("webhooks", {
  id: id(),
  name: varchar("name", { length: 128 }).notNull(),
  url: varchar("url", { length: 1000 }).notNull(),
  secret: varchar("secret", { length: 128 }).notNull(),
  events: json("events").$type<string[]>().notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdBy: int("createdBy"),
  createdAt: createdAt(),
});

export const webhookDeliveries = mysqlTable(
  "webhook_deliveries",
  {
    id: id(),
    webhookId: int("webhookId")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    deliveryId: varchar("deliveryId", { length: 64 }).notNull(),
    event: varchar("event", { length: 64 }).notNull(),
    payload: json("payload").notNull(),
    /** pending | success | failed */
    status: varchar("status", { length: 16 }).default("pending").notNull(),
    attempts: int("attempts").default(0).notNull(),
    responseCode: int("responseCode"),
    responseBody: varchar("responseBody", { length: 1000 }),
    nextAttemptAt: timestamp("nextAttemptAt"),
    claimToken: varchar("claimToken", { length: 64 }),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    claimedAt: timestamp("claimedAt"),
    createdAt: createdAt(),
  },
  t => [
    index("wd_hook").on(t.webhookId),
    index("wd_status").on(t.status, t.nextAttemptAt),
  ]
);

/* ------------------------------------------------------------------ */
/* Personalization, templates, scheduled reports, equipment calendar   */
/* (2026-11-07, migration 0006 — additive only)                        */
/* ------------------------------------------------------------------ */

/** One row per user. `prefs` is validated/merged by shared/prefs.ts. */
export const userPrefs = mysqlTable("user_prefs", {
  userId: int("userId").primaryKey(),
  prefs: json("prefs").$type<Record<string, unknown>>().notNull(),
  /** Optimistic-concurrency counter, bumped on every save. */
  version: int("version").default(1).notNull(),
  updatedAt: updatedAt(),
});

/** Saved list views (columns, filters, sort, grouping) per list screen. */
export const savedViews = mysqlTable(
  "saved_views",
  {
    id: id(),
    ownerId: int("ownerId").notNull(),
    /** jobs | tasks | logs | deliveries | drawings | timesheet */
    listKey: varchar("listKey", { length: 48 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    config: json("config").$type<Record<string, unknown>>().notNull(),
    isShared: boolean("isShared").default(false).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("sv_list").on(t.listKey, t.ownerId)]
);

/** Company dashboard templates saved by admins (built-in templates live in code). */
export const dashboardTemplates = mysqlTable("dashboard_templates", {
  id: id(),
  name: varchar("name", { length: 200 }).notNull(),
  description: text("description"),
  category: varchar("category", { length: 48 }),
  widgets: json("widgets").$type<DashboardWidget[]>().notNull(),
  filters: json("filters").$type<DashboardFilters>(),
  createdBy: int("createdBy").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Run-time parameters for a report run (dashboard filters, prompts, schedules). */
export type ReportRunParams = {
  projectIds?: number[];
  from?: string;
  to?: string;
};

export const reportSchedules = mysqlTable(
  "report_schedules",
  {
    id: id(),
    reportId: int("reportId").notNull(),
    ownerId: int("ownerId").notNull(),
    /** weekly | monthly */
    frequency: varchar("frequency", { length: 16 }).notNull(),
    /** ISO weekday 1 = Monday … 7 = Sunday (weekly). */
    dayOfWeek: int("dayOfWeek"),
    /** 1–28 (monthly). */
    dayOfMonth: int("dayOfMonth"),
    /** Hour of day in the organization time zone, 0–23. */
    hour: int("hour").default(6).notNull(),
    recipientIds: json("recipientIds").$type<number[]>().notNull(),
    params: json("params").$type<ReportRunParams>(),
    isActive: boolean("isActive").default(true).notNull(),
    lastRunAt: timestamp("lastRunAt"),
    nextRunAt: timestamp("nextRunAt"),
    lastError: varchar("lastError", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("rsch_report").on(t.reportId),
    index("rsch_next").on(t.isActive, t.nextRunAt),
  ]
);

/** Stored report output. One row per recipient, run with that recipient's permissions. */
export const reportSnapshots = mysqlTable(
  "report_snapshots",
  {
    id: id(),
    reportId: int("reportId").notNull(),
    scheduleId: int("scheduleId"),
    /** The user this snapshot was produced for (and who may read it). */
    userId: int("userId").notNull(),
    reportName: varchar("reportName", { length: 200 }).notNull(),
    config: json("config").$type<ReportConfig>().notNull(),
    params: json("params").$type<ReportRunParams>(),
    result: json("result").notNull(),
    rowCount: int("rowCount").default(0).notNull(),
    createdAt: createdAt(),
  },
  t => [
    index("rsnap_user").on(t.userId, t.createdAt),
    index("rsnap_report").on(t.reportId),
  ]
);

/** Crane / equipment calendar: which unit is committed to which job, when. */
export const equipmentBookings = mysqlTable(
  "equipment_bookings",
  {
    id: id(),
    equipmentId: int("equipmentId")
      .notNull()
      .references(() => equipment.id, { onDelete: "restrict" }),
    projectId: int("projectId").notNull(),
    taskId: int("taskId").references(() => tasks.id, {
      onDelete: "set null",
    }),
    startDate: day("startDate").notNull(),
    endDate: day("endDate").notNull(),
    /** planned | confirmed | onsite | released | cancelled */
    status: varchar("status", { length: 16 }).default("planned").notNull(),
    operator: varchar("operator", { length: 200 }),
    notes: varchar("notes", { length: 1000 }),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("eb_equip").on(t.equipmentId, t.startDate),
    index("eb_project").on(t.projectId),
  ]
);

/**
 * Crane lift plans (field tools). `data` holds the full plan document (shared/lift.ts liftPlanDataSchema):
 * crane + load chart, lifts, obstacles, site checks and crew. `version` is the optimistic-concurrency counter.
 * status: draft | issued | void. Issued plans are re-evaluated on the server and are read-only until voided.
 */
export const liftPlans = mysqlTable(
  "lift_plans",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    status: varchar("status", { length: 12 }).default("draft").notNull(),
    version: int("version").default(1).notNull(),
    data: json("data").$type<unknown>().notNull(),
    createdBy: int("createdBy"),
    updatedBy: int("updatedBy"),
    issuedBy: int("issuedBy"),
    issuedAt: timestamp("issuedAt"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("lp_project").on(t.projectId, t.updatedAt)]
);

/**
 * Imported 3D models (IFC / GLB) per job. The file lives in project storage under `fileKey` and is served only
 * through GET /api/model-imports/:id/file. status: processing (uploaded, element index not saved yet) |
 * ready | failed. `transform` is the placement used to line the import up with the drawing model
 * (shared/modelImport.ts importTransformSchema). Soft delete only (storage has no runtime delete).
 */
export const modelImports = mysqlTable(
  "model_imports",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    format: varchar("format", { length: 8 }).notNull(),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    fileKey: varchar("fileKey", { length: 500 }).notNull(),
    sizeBytes: int("sizeBytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    status: varchar("status", { length: 12 }).default("processing").notNull(),
    elementCount: int("elementCount").default(0).notNull(),
    meta: json("meta").$type<unknown>(),
    transform: json("transform").$type<unknown>(),
    visible: boolean("visible").default(true).notNull(),
    errorMessage: varchar("errorMessage", { length: 500 }),
    version: int("version").default(1).notNull(),
    isDeleted: boolean("isDeleted").default(false).notNull(),
    createdBy: int("createdBy"),
    updatedBy: int("updatedBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("mi_project").on(t.projectId, t.isDeleted)]
);

/**
 * Element index of an IFC import (one row per IFC product with a GlobalId), saved in chunks by the uploading
 * browser and validated by the server. Erection tracking keys IFC members as `ifc:<guid>`
 * (shared/modelImport.ts importPieceKey), so status carries over to a re-issued model with the same GlobalIds.
 * Lengths in feet, weight in pounds, centre point in model feet before the import's placement transform.
 */
export const modelImportElements = mysqlTable(
  "model_import_elements",
  {
    id: id(),
    importId: int("importId")
      .notNull()
      .references(() => modelImports.id, { onDelete: "cascade" }),
    projectId: int("projectId").notNull(),
    guid: varchar("guid", { length: 32 }).notNull(),
    ifcType: varchar("ifcType", { length: 64 }).notNull(),
    name: varchar("name", { length: 255 }),
    pieceMark: varchar("pieceMark", { length: 120 }),
    profile: varchar("profile", { length: 120 }),
    material: varchar("material", { length: 120 }),
    lengthFt: double("lengthFt"),
    weightLb: double("weightLb"),
    storey: varchar("storey", { length: 120 }),
    cx: double("cx"),
    cy: double("cy"),
    cz: double("cz"),
  },
  t => [
    uniqueIndex("mie_import_guid").on(t.importId, t.guid),
    index("mie_project_guid").on(t.projectId, t.guid),
  ]
);

/** Append-only evidence, intentionally retained if a draft report is removed. */
export const dailyReportPostings = mysqlTable(
  "daily_report_postings",
  {
    id: id(),
    reportId: int("reportId")
      .notNull()
      .references(() => dailyReports.id, {
        onDelete: "restrict",
      }),
    action: varchar("action", { length: 16 }).notNull(),
    requestId: varchar("requestId", { length: 64 }),
    actorId: int("actorId").notNull(),
    reversesId: int("reversesId").references(
      (): AnyMySqlColumn => dailyReportPostings.id,
      {
        onDelete: "restrict",
      }
    ),
    recomputedAt: timestamp("recomputedAt"),
    recomputeAttempts: int("recomputeAttempts").notNull().default(0),
    recomputeError: varchar("recomputeError", { length: 500 }),
    recomputeNextAttemptAt: timestamp("recomputeNextAttemptAt"),
    recomputeFailedAt: timestamp("recomputeFailedAt"),
    snapshot: json("snapshot").notNull(),
    createdAt: createdAt(),
  },
  t => [
    index("drposting_report").on(t.reportId),
    uniqueIndex("drposting_request").on(t.reportId, t.requestId),
  ]
);

// OFFLINE RECEIPTS 0010: user-scoped durable atomic mutation acknowledgements.
export const offlineOperationReceipts = mysqlTable(
  "offline_operation_receipts",
  {
    id: id(),
    userId: int("userId").notNull(),
    operationId: varchar("operationId", { length: 36 }).notNull(),
    kind: varchar("kind", { length: 32 }).notNull(),
    payloadHash: varchar("payloadHash", { length: 64 }).notNull(),
    response: json("response"),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("offline_receipt_user_operation").on(t.userId, t.operationId),
  ]
);

/** Immutable piece contribution; void releases its active identity but retains evidence. */
export const productionEvents = mysqlTable(
  "production_events",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    reportId: int("reportId")
      .notNull()
      .references(() => dailyReports.id, {
        onDelete: "restrict",
      }),
    taskId: int("taskId")
      .notNull()
      .references(() => tasks.id, {
        onDelete: "restrict",
      }),
    requestId: varchar("requestId", { length: 64 }).notNull(),
    pieceKey: varchar("pieceKey", { length: 240 }).notNull(),
    activePieceKey: varchar("activePieceKey", { length: 240 }),
    fingerprint: varchar("fingerprint", { length: 100 }).notNull(),
    name: varchar("name", { length: 250 }).notNull(),
    workDate: day("workDate").notNull(),
    weightLb: double("weightLb"),
    tons: double("tons").notNull(),
    pieces: int("pieces").default(1).notNull(),
    status: varchar("status", { length: 16 }).default("draft").notNull(),
    sourceSnapshot: json("sourceSnapshot").notNull(),
    createdBy: int("createdBy").notNull(),
    createdAt: createdAt(),
    voidedBy: int("voidedBy"),
    voidedAt: timestamp("voidedAt"),
    voidReason: varchar("voidReason", { length: 500 }),
  },
  t => [
    uniqueIndex("production_active_piece").on(t.projectId, t.activePieceKey),
    uniqueIndex("production_request_piece").on(
      t.projectId,
      t.requestId,
      t.pieceKey
    ),
    index("production_report").on(t.reportId),
  ]
);

/** Offline membership provisioning audit; no application mutation endpoint. */
export const tenantMembershipAudit = mysqlTable("tenant_membership_audit", {
  id: bigint("id", { mode: "number", unsigned: true })
    .autoincrement()
    .primaryKey(),
  occurredAt: timestamp("occurredAt").defaultNow().notNull(),
  tenantId: varchar("tenantId", { length: 128 }).notNull(),
  operatorName: varchar("operatorName", { length: 255 }).notNull(),
  action: varchar("action", { length: 16 }).notNull(),
  openId: varchar("openId", { length: 64 }).notNull(),
  reason: text("reason").notNull(),
  verificationReference: text("verificationReference").notNull(),
  beforeState: json("beforeState"),
  afterState: json("afterState"),
});

/** Normalized current state and append-only audit; scoped to the selected tenant database. */
export const modelWorkspacePieces = mysqlTable(
  "model_workspace_pieces",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    pieceKey: varchar("pieceKey", { length: 240 }).notNull(),
    state: json("state").notNull(),
  },
  t => [uniqueIndex("model_workspace_piece").on(t.projectId, t.pieceKey)]
);
export const modelWorkspaceEvents = mysqlTable(
  "model_workspace_events",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    pieceKey: varchar("pieceKey", { length: 240 }).notNull(),
    event: json("event").notNull(),
  },
  t => [
    index("model_workspace_history").on(t.projectId, t.id),
    index("model_workspace_piece_history").on(t.projectId, t.pieceKey, t.id),
  ]
);
export const modelWorkspaceReceipts = mysqlTable(
  "model_workspace_receipts",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    requestId: varchar("requestId", { length: 36 }).notNull(),
    payloadHash: varchar("payloadHash", { length: 64 }).notNull(),
    version: int("version").notNull(),
  },
  t => [uniqueIndex("model_workspace_request").on(t.projectId, t.requestId)]
);

/** Tenant-local invitation: bearer secret is stored only as SHA-256. */
export const tenantInvitations = mysqlTable(
  "tenant_invitations",
  {
    id: id(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    roleKey: varchar("roleKey", { length: 64 }).notNull(),
    projectId: int("projectId").notNull(),
    status: varchar("status", { length: 16 }).default("pending").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    createdBy: int("createdBy").notNull(),
    createdAt: createdAt(),
    claimedOpenId: varchar("claimedOpenId", { length: 64 }),
    claimedName: varchar("claimedName", { length: 255 }),
    claimedEmail: varchar("claimedEmail", { length: 320 }),
    claimedAt: timestamp("claimedAt"),
    approvedBy: int("approvedBy"),
    approvedAt: timestamp("approvedAt"),
    revokedAt: timestamp("revokedAt"),
  },
  t => [
    uniqueIndex("invite_token_hash").on(t.tokenHash),
    index("invite_status").on(t.status),
  ]
);

/** Durable scheduled occurrence; completed recipient receipts survive lease expiry and process death. */
export const reportScheduleRuns = mysqlTable(
  "report_schedule_runs",
  {
    id: id(),
    scheduleId: int("scheduleId").notNull(),
    dueAt: timestamp("dueAt").notNull(),
    revision: varchar("revision", { length: 64 }).notNull(),
    token: varchar("token", { length: 36 }).notNull(),
    leaseUntil: timestamp("leaseUntil").notNull(),
    attempts: int("attempts").notNull().default(0),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("report_run_occurrence").on(t.scheduleId, t.dueAt, t.revision),
  ]
);
export const reportScheduleReceipts = mysqlTable(
  "report_schedule_receipts",
  {
    id: id(),
    runId: int("runId").notNull(),
    userId: int("userId").notNull(),
    snapshotId: int("snapshotId"),
    notificationId: int("notificationId"),
    status: varchar("status", { length: 16 }).notNull(),
    createdAt: createdAt(),
  },
  t => [uniqueIndex("report_run_recipient").on(t.runId, t.userId)]
);

/* ------------------------------------------------------------------ */
/* Assistant: memory of what the app does not already know, and usage  */
/* ------------------------------------------------------------------ */
/**
 * Notes the assistant keeps (docs/ASSISTANT.md). Never the system of record: jobs, pieces, costs and dates are
 * always read live. Rows are superseded, not edited, so history survives.
 */
export const assistantMemories = mysqlTable(
  "assistant_memories",
  {
    id: id(),
    /** preference | decision | watch | fact | session */
    kind: varchar("kind", { length: 16 }).notNull(),
    /** user | job | company */
    scope: varchar("scope", { length: 8 }).notNull(),
    ownerUserId: int("ownerUserId"),
    projectId: int("projectId"),
    body: varchar("body", { length: 600 }).notNull(),
    /** stated | confirmed | learned */
    source: varchar("source", { length: 12 }).notNull(),
    /** active | pending | superseded | resolved */
    status: varchar("status", { length: 12 }).default("active").notNull(),
    financial: boolean("financial").default(false).notNull(),
    createdBy: int("createdBy").notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp("lastUsedAt"),
    /** Watch items: the day to remind. */
    dueDate: day("dueDate"),
    notifiedAt: timestamp("notifiedAt"),
    reviewAfter: day("reviewAfter"),
  },
  t => [
    index("am_user").on(t.ownerUserId, t.status, t.kind),
    index("am_job").on(t.projectId, t.status, t.kind),
    index("am_due").on(t.status, t.kind, t.dueDate),
  ]
);
export const assistantMemoryLinks = mysqlTable(
  "assistant_memory_links",
  {
    id: id(),
    memoryId: int("memoryId")
      .notNull()
      .references(() => assistantMemories.id, { onDelete: "cascade" }),
    /** about_job | about_person | about_company | about_sheet | about_piece | supersedes */
    relation: varchar("relation", { length: 16 }).notNull(),
    targetId: varchar("targetId", { length: 64 }).notNull(),
  },
  t => [
    uniqueIndex("aml_uq").on(t.memoryId, t.relation, t.targetId),
    index("aml_target").on(t.relation, t.targetId),
  ]
);
/** One row per model call: the app-side monthly spend stop reads this. Cost is an estimate from token counts. */
export const assistantUsage = mysqlTable(
  "assistant_usage",
  {
    id: id(),
    userId: int("userId").notNull(),
    /** YYYY-MM in the company time zone */
    month: varchar("month", { length: 7 }).notNull(),
    model: varchar("model", { length: 64 }).notNull(),
    inputTokens: int("inputTokens").notNull(),
    outputTokens: int("outputTokens").notNull(),
    costUsd: double("costUsd").notNull(),
    createdAt: createdAt(),
  },
  t => [index("au_month").on(t.month)]
);

// ---------- Schedule of values and pay applications ----------
/** One line of a job's schedule of values. `section` separates base contract lines from change order lines. */
export const sovLines = mysqlTable(
  "sov_lines",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    section: varchar("section", { length: 16 }).default("base").notNull(),
    itemNo: int("itemNo").notNull(),
    description: varchar("description", { length: 300 }).notNull(),
    scheduledValue: double("scheduledValue").default(0).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("sov_project").on(t.projectId)]
);

/** A monthly application for payment. Applications are cumulative in `number` order. */
export const payApps = mysqlTable(
  "pay_apps",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    number: int("number").notNull(),
    periodTo: day("periodTo").notNull(),
    applicationDate: day("applicationDate"),
    /** draft = editable; submitted = locked. */
    status: varchar("status", { length: 16 }).default("draft").notNull(),
    retainagePct: double("retainagePct").default(0).notNull(),
    storedRetainagePct: double("storedRetainagePct").default(0).notNull(),
    notes: varchar("notes", { length: 1000 }),
    createdBy: int("createdBy"),
    submittedBy: int("submittedBy"),
    submittedAt: timestamp("submittedAt"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [uniqueIndex("payapp_project_number").on(t.projectId, t.number)]
);

/** Work completed this period and material presently stored, per SOV line, on one application. */
export const payAppLines = mysqlTable(
  "pay_app_lines",
  {
    id: id(),
    payAppId: int("payAppId")
      .notNull()
      .references(() => payApps.id, { onDelete: "cascade" }),
    sovLineId: int("sovLineId")
      .notNull()
      .references(() => sovLines.id, {
        onDelete: "restrict",
      }),
    thisPeriod: double("thisPeriod").default(0).notNull(),
    stored: double("stored").default(0).notNull(),
    updatedAt: updatedAt(),
  },
  t => [
    uniqueIndex("payappline_app_line").on(t.payAppId, t.sovLineId),
    index("payappline_line").on(t.sovLineId),
  ]
);

// ---------- Notes ----------
/** A person's own running notes. `projectId` null = a general note; otherwise the note belongs to that job. Private to its author. */
export const userNotes = mysqlTable(
  "user_notes",
  {
    id: id(),
    userId: int("userId").notNull(),
    projectId: int("projectId"),
    body: text("body").notNull(),
    pinned: boolean("pinned").default(false).notNull(),
    /** Set only when the text is changed, so pinning does not make a note look edited. */
    editedAt: timestamp("editedAt"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("usernote_user_project").on(t.userId, t.projectId)]
);

// ---------- Schedule readiness ----------
/** Something that must be true before work can start: a drawing approval, material, shop fabrication, site readiness. */
export const readinessRecords = mysqlTable(
  "readiness_records",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    kind: varchar("kind", { length: 12 }).notNull(),
    ref: varchar("ref", { length: 200 }).notNull(),
    status: varchar("status", { length: 12 }).default("open").notNull(),
    forecastDate: day("forecastDate"),
    actualDate: day("actualDate"),
    /** none | log | delivery | sheet. A linked record follows that app record's status and dates. */
    linkType: varchar("linkType", { length: 12 }).default("none").notNull(),
    linkId: int("linkId"),
    notes: varchar("notes", { length: 1000 }),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("readiness_project").on(t.projectId)]
);
/** A readiness record attached to a task: the task waits on it. */
export const taskGates = mysqlTable(
  "task_gates",
  {
    id: id(),
    projectId: int("projectId").notNull(),
    taskId: int("taskId")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    recordId: int("recordId")
      .notNull()
      .references(() => readinessRecords.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("task_gate_uq").on(t.taskId, t.recordId),
    index("task_gate_record").on(t.recordId),
    index("task_gate_project").on(t.projectId),
  ]
);

// ---------- Release readiness ----------
/** The go/no-go checklist for a sequence before a crew starts on it (shared/release.ts). One per sequence. */
export const sequenceReleases = mysqlTable(
  "sequence_releases",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** The sequence (a task of kind "sequence") this checklist releases. */
    sequenceTaskId: int("sequenceTaskId")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    reviewDate: day("reviewDate"),
    /** Nine gates, each ready | not_ready | not_required. */
    gates: json("gates").$type<ReleaseGates>().notNull(),
    blockerOwner: varchar("blockerOwner", { length: 120 }),
    nextAction: varchar("nextAction", { length: 500 }),
    actionDue: day("actionDue"),
    released: boolean("released").default(false).notNull(),
    /** Set by the server from the signed-in person at release; never typed. */
    releasedBy: varchar("releasedBy", { length: 120 }),
    releasedByUserId: int("releasedByUserId"),
    releaseDate: day("releaseDate"),
    reference: varchar("reference", { length: 200 }),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    uniqueIndex("seq_release_uq").on(t.sequenceTaskId),
    index("seq_release_project").on(t.projectId),
  ]
);
