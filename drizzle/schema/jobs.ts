import {
  type AnyMySqlColumn,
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
import { id, createdAt, updatedAt, day } from "./columns";
import {
  calendars,
  companies,
  crews,
  equipment,
  jobRoles,
} from "./organization";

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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    /** A crew assigned as one unit: every member carries `allocationPct`. Deleting the crew removes the line. */
    crewId: int("crewId").references(() => crews.id, {
      onDelete: "cascade",
    }),
    allocationPct: double("allocationPct").default(100).notNull(),
  },
  t => [
    index("ta_task").on(t.taskId),
    index("ta_user").on(t.userId),
    index("ta_company").on(t.companyId),
    index("ta_crew").on(t.crewId),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    /** Receiving count at the gate: pieces counted off the truck, short against the ticket, and damaged. */
    piecesCounted: int("piecesCounted"),
    piecesShort: int("piecesShort"),
    piecesDamaged: int("piecesDamaged"),
    receivedBy: int("receivedBy"),
    receivedAt: timestamp("receivedAt"),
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
