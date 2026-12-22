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
import { users } from "./organization";
import { projects, tasks } from "./jobs";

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
  /** How it is entered: "amount" (dollars), "mile" or "day" (a count times a rate). */
  unit: varchar("unit", { length: 8 }).default("amount").notNull(),
  /** Dollars per mile or day. Empty: the person enters the rate on the expense. */
  rate: double("rate"),
  isActive: boolean("isActive").default(true).notNull(),
});

/**
 * One person's expenses for a trip or a period, sent in and paid back together. The dollars and the
 * approvals stay on the expenses; what state a report is in is worked out from them (shared/expenseReports.ts).
 */
export const expenseReports = mysqlTable(
  "expense_reports",
  {
    id: id(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: varchar("title", { length: 160 }).notNull(),
    purpose: varchar("purpose", { length: 500 }),
    periodStart: day("periodStart").notNull(),
    periodEnd: day("periodEnd").notNull(),
    /** Cash already given to the person for this report. */
    advance: double("advance").default(0).notNull(),
    submittedAt: timestamp("submittedAt"),
    paidOn: day("paidOn"),
    paidMethod: varchar("paidMethod", { length: 32 }),
    paidRef: varchar("paidRef", { length: 80 }),
    paidBy: int("paidBy").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("er_user").on(t.userId)]
);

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
    /** Miles or days, what they are, and the dollars for each; empty for a plain amount. */
    quantity: double("quantity"),
    unit: varchar("unit", { length: 8 }),
    unitRate: double("unitRate"),
    /** "personal" is paid back to the person; "company" went on a company card or account. */
    paidWith: varchar("paidWith", { length: 16 }).default("personal").notNull(),
    reportId: int("reportId").references(() => expenseReports.id, {
      onDelete: "set null",
    }),
    billable: boolean("billable").default(true).notNull(),
    costable: boolean("costable").default(true).notNull(),
    state: varchar("state", { length: 16 }).default("saved").notNull(),
    receiptUrl: varchar("receiptUrl", { length: 1000 }),
    /** Why there is no receipt, when one is expected. */
    noReceiptReason: varchar("noReceiptReason", { length: 300 }),
    approvedBy: int("approvedBy"),
    approvedAt: timestamp("approvedAt"),
    rejectReason: varchar("rejectReason", { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [
    index("exp_project").on(t.projectId),
    index("exp_user").on(t.userId),
    index("exp_report").on(t.reportId),
  ]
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
  /**
   * Date field whose day starts the contract-notice clock (the day the event happened). Defaults to the
   * field keyed `event_date` when the log type has one; without a date the clock runs from creation.
   */
  eventDateField?: string;
  /** Days a due-date clock runs when the item has no due date. Default 7; 0 means no clock. */
  defaultResponseDays?: number;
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
    projectId: int("projectId").references(() => projects.id, {
      onDelete: "restrict",
    }),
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
