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
import { id, createdAt, updatedAt, day } from "./columns";
import { projects, tasks } from "./jobs";
import type { ReviewFinding, ReviewedSheet } from "../../shared/drawingReview";
import type { MarkStatus, MarkStyle } from "../../shared/marks";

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
    projectId: int("projectId").references(() => projects.id, {
      onDelete: "restrict",
    }),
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

/**
 * A phone or browser that asked for push notifications. One row per device and user; the endpoint is the
 * push service's own address for that device (Google, Apple, Mozilla or Microsoft), and the two keys encrypt
 * each message so only that device can read it.
 */
export const pushSubscriptions = mysqlTable(
  "push_subscriptions",
  {
    id: id(),
    userId: int("userId").notNull(),
    endpoint: varchar("endpoint", { length: 1000 }).notNull(),
    /** SHA-256 of the endpoint: the endpoint itself is too long for a unique index. */
    endpointHash: varchar("endpointHash", { length: 64 }).notNull(),
    p256dh: varchar("p256dh", { length: 255 }).notNull(),
    auth: varchar("auth", { length: 64 }).notNull(),
    createdAt: createdAt(),
  },
  t => [
    uniqueIndex("ps_endpoint").on(t.endpointHash),
    index("ps_user").on(t.userId),
  ]
);

export const activities = mysqlTable(
  "activities",
  {
    id: id(),
    projectId: int("projectId").references(() => projects.id, {
      onDelete: "restrict",
    }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    entityType: varchar("entityType", { length: 32 }),
    entityId: int("entityId"),
    name: varchar("name", { length: 255 }).notNull(),
    category: varchar("category", { length: 32 }).default("other").notNull(),
    sheetNumber: varchar("sheetNumber", { length: 64 }),
    currentRevision: varchar("currentRevision", { length: 16 }),
    /** The folder it is filed in; null is the top level of the job's documents. */
    folderId: int("folderId"),
    /** Site photos: where it was taken, the piece, sheet or detail it is of, and what it shows. */
    photoLocation: varchar("photoLocation", { length: 160 }),
    photoRef: varchar("photoRef", { length: 160 }),
    photoNote: varchar("photoNote", { length: 500 }),
    /** From the camera, when the photo carries them. */
    takenAt: timestamp("takenAt"),
    latitude: double("latitude"),
    longitude: double("longitude"),
    isDeleted: boolean("isDeleted").default(false).notNull(),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("doc_project").on(t.projectId),
    index("doc_folder").on(t.projectId, t.folderId),
  ]
);

/**
 * Folders for a job's documents, nested to any shape the job team wants. A folder with no parent
 * sits at the top level. Rules (names, depth, moving) live in shared/documentFolders.ts.
 */
export const documentFolders = mysqlTable(
  "document_folders",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    parentId: int("parentId"),
    name: varchar("name", { length: 120 }).notNull(),
    createdBy: int("createdBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("docfolder_project").on(t.projectId, t.parentId)]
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    /** Small JPEG (long edge 480 px) for the drawings thumbnail view. */
    thumbKey: varchar("thumbKey", { length: 500 }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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

/**
 * Drawing reviews by the assistant (F16, migration 0036): which sheets were read and what was found. Findings are
 * kept as one JSON list (see shared/drawingReview.ts); a finding turned into an RFI draft records the log item's id.
 */
export const drawingReviews = mysqlTable(
  "drawing_reviews",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
    userId: int("userId").notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    /** unknown | approval | fabrication | erection | contract */
    stage: varchar("stage", { length: 16 }).default("unknown").notNull(),
    focus: varchar("focus", { length: 1000 }),
    sheets: json("sheets").$type<ReviewedSheet[]>().notNull(),
    findings: json("findings").$type<ReviewFinding[]>().notNull(),
    summary: text("summary"),
    model: varchar("model", { length: 64 }),
    costUsd: double("costUsd").default(0).notNull(),
    /** running | done | failed. A review runs after the request that started it has answered. */
    status: varchar("status", { length: 12 }).default("done").notNull(),
    /** Why a failed review failed, in words for the person who started it. */
    error: varchar("error", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("drw_review_project").on(t.projectId, t.createdAt)]
);
export type DrawingReview = typeof drawingReviews.$inferSelect;

/** The three title-block boxes (sheet no., title, revision) per job, as fractions of the page. */
export type TbRect = { x: number; y: number; w: number; h: number };
export const drawingTitleBlocks = mysqlTable("drawing_title_blocks", {
  projectId: int("projectId")
    .primaryKey()
    .references(() => projects.id, {
      onDelete: "restrict",
    }),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
    /** Line width, dashes, fill, opacity and text size; null draws the plain look. */
    style: json("style").$type<MarkStyle>(),
    /** Review status: open, accepted, rejected or completed, with who set it and when. */
    status: varchar("status", { length: 12 })
      .$type<MarkStatus>()
      .default("open")
      .notNull(),
    statusBy: int("statusBy"),
    statusAt: timestamp("statusAt"),
    /** Removed: hidden everywhere, kept a while so undo returns the same markup. */
    deletedAt: timestamp("deletedAt"),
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
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, {
        onDelete: "restrict",
      }),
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
  projectId: int("projectId")
    .primaryKey()
    .references(() => projects.id, {
      onDelete: "restrict",
    }),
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
