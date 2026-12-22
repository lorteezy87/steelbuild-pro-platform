import {
  type AnyMySqlColumn,
  boolean,
  bigint,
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
import type { ReleaseGates } from "../../shared/release";
import { id, createdAt, updatedAt, day } from "./columns";
import { equipment } from "./organization";
import { dailyReports, projects, tasks } from "./jobs";
import {
  type DashboardFilters,
  type DashboardWidget,
  type ReportConfig,
} from "./documents";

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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    pieceKey: varchar("pieceKey", { length: 240 }).notNull(),
    state: json("state").notNull(),
  },
  t => [uniqueIndex("model_workspace_piece").on(t.projectId, t.pieceKey)]
);
export const modelWorkspaceEvents = mysqlTable(
  "model_workspace_events",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId").references(() => projects.id, {
      onDelete: "set null",
    }),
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

/**
 * One piece of assistant work running in the background (a chat turn, a daily report draft) and, for a short
 * while, its answer. In the database because the app runs more than one process: the request that asks for the
 * answer often reaches a different process from the one doing the work. Rows are deleted soon after they finish.
 */
export const assistantJobs = mysqlTable(
  "assistant_jobs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: int("userId").notNull(),
    kind: varchar("kind", { length: 32 }).notNull(),
    /** "user:kind" while running, null once finished: the unique index allows one at a time per person and kind. */
    activeKey: varchar("activeKey", { length: 64 }),
    /** Milliseconds since 1970, like the two below. */
    startedAt: bigint("startedAt", { mode: "number" }).notNull(),
    /** Renewed by the process doing the work. A running row whose beat has stopped was cut off by a restart. */
    beatAt: bigint("beatAt", { mode: "number" }).notNull(),
    finishedAt: bigint("finishedAt", { mode: "number" }),
    result: json("result").$type<unknown>(),
    error: json("error").$type<{ code: string; message: string }>(),
  },
  t => [
    uniqueIndex("aj_active").on(t.activeKey),
    index("aj_finished").on(t.finishedAt),
  ]
);

/** The lines the AI proposed for one daily report draft. Kept to compare with what the foreman submits. */
export type AiDraftLines = {
  crew: Array<{ userId: number; stHours: number; otHours: number }>;
  equipment: Array<{
    equipmentId: number;
    operatingHours: number;
    standbyHours: number;
  }>;
  progress: Array<{ taskId: number; tons: number; pieces: number }>;
};
/** How the submitted report compares with the AI's lines, worked out once at the first submit. */
export type AiDraftOutcome = {
  crewChanged: number;
  crewRemoved: number;
  equipmentChanged: number;
  progressChanged: number;
  linesAdded: number;
};
/**
 * One AI daily report draft. Linked to the report when the foreman saves it, scored at the first submit: the
 * share of drafts whose hours went in as drafted is how we know the draft saves the foreman time.
 */
export const dailyAiDrafts = mysqlTable(
  "daily_ai_drafts",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    reportId: int("reportId").references(() => dailyReports.id, {
      onDelete: "set null",
    }),
    userId: int("userId"),
    lines: json("lines").$type<AiDraftLines>().notNull(),
    photosRead: int("photosRead").default(0).notNull(),
    costUsd: double("costUsd").default(0).notNull(),
    createdAt: createdAt(),
    submittedAt: timestamp("submittedAt"),
    hoursKept: boolean("hoursKept"),
    tonsKept: boolean("tonsKept"),
    outcome: json("outcome").$type<AiDraftOutcome>(),
  },
  t => [
    index("dad_project").on(t.projectId, t.createdAt),
    index("dad_report").on(t.reportId),
  ]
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
    projectId: int("projectId").references(() => projects.id, {
      onDelete: "restrict",
    }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
