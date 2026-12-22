import { strToU8, zipSync } from "fflate";

/**
 * Snapshot transaction for the export (the export only ever SELECTs). The
 * managed database is TiDB, which rejects "START TRANSACTION READ ONLY"
 * (ER_NOT_SUPPORTED_YET 1235), so no accessMode. One characteristic only:
 * drizzle joins several with a space ("with consistent snapshot read only"),
 * which MySQL rejects. WITH CONSISTENT SNAPSHOT under REPEATABLE READ gives
 * every CSV the same point-in-time view on both TiDB and MySQL.
 */
export const EXPORT_TRANSACTION = {
  isolationLevel: "repeatable read",
  withConsistentSnapshot: true,
} as const;

export const UTF8_BOM = "\uFEFF";
export const USER_EXPORT_COLUMNS = [
  "id",
  "name",
  "email",
  "title",
  "phone",
  "accessType",
  "role",
  "isActive",
] as const;
/** Defense in depth for future schema changes; production queries also use explicit allowlists. */
const SECRET_COLUMN =
  /password|credential|token|secret|session|oauth|openid|loginmethod/i;
export function selectExportColumns(
  columns: readonly string[],
  allowed: readonly string[]
): string[] {
  const available = new Set(columns);
  return allowed.filter(
    column => available.has(column) && !SECRET_COLUMN.test(column)
  );
}
export function csvCell(value: unknown): string {
  let text: string;
  if (value == null) text = "";
  else if (value instanceof Date) text = value.toISOString();
  else if (typeof value === "number")
    text = Number.isFinite(value) ? String(value) : "";
  else if (typeof value === "boolean") text = value ? "true" : "false";
  else if (typeof value === "string")
    text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  else text = JSON.stringify(value) ?? "";
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export function csvRows(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[]
): string {
  return rows
    .map(row => columns.map(column => csvCell(row[column])).join(",") + "\r\n")
    .join("");
}
export function makeCsv(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[]
): string {
  return (
    UTF8_BOM + columns.map(csvCell).join(",") + "\r\n" + csvRows(rows, columns)
  );
}
export type ExportIdentity = {
  id: number;
  name: string | null;
  email: string | null;
};
export function makeManifest(
  generatedAt: Date,
  generatedBy: ExportIdentity,
  rowCounts: Record<string, number>,
  gitCommit?: string | null
) {
  return {
    formatVersion: 1,
    generatedAt: generatedAt.toISOString(),
    generatedBy: {
      id: generatedBy.id,
      name: generatedBy.name,
      email: generatedBy.email,
    },
    gitCommit: gitCommit || null,
    tables: { ...rowCounts },
    csv: {
      encoding: "UTF-8 with BOM",
      lineEnding: "CRLF",
      dates: "ISO 8601",
      formulaProtection:
        "Apostrophe prefixed to dangerous string cells; numeric cells unchanged",
    },
    excludes: [
      "PDF and other binary files",
      "password hashes",
      "local credentials",
      "API token hashes",
      "webhook secrets",
      "sessions",
      "OAuth identifiers",
    ],
  };
}
export const EXPORT_README = `SteelBuild Pro — administrative data export\r\n\r\nThis archive contains organization-wide job, log, time, cost, reference and configuration data. Treat it as confidential and store it in a secure location.\r\n\r\nEach CSV is UTF-8 with a BOM for Excel, RFC 4180 quoted, and uses ISO dates. String cells beginning with =, +, -, @, TAB or CR have an apostrophe prefix to prevent spreadsheet formulas. Numeric cells are not modified. Booleans are true/false; nulls are blank; structured values are JSON.\r\n\r\nJobs are projects. Tasks include sequences and milestones. Baselines contain summary metadata and taskCount, not full task snapshots. Workflow items and bids include flattened custom fields named field.<definition ID>.<key>; workflow_field_definitions.csv explains their labels and types. Bids are the items in the bid workflow app and are also present in workflow_items.csv. Workflow events include historical transition comments; comments.csv contains general comments. All related IDs are preserved.\r\n\r\nmodel_reads.csv holds the framing read of each drawing sheet revision page. model_jobs.csv holds each job's model settings as JSON, including manual stairs, stair layout profiles and generated stair drafts. Legacy journals remain until first model access; normalized current state and audit events are in model_workspace_pieces.csv and model_workspace_events.csv after migration. model_imports.csv holds IFC/GLB import metadata, placement, visibility, status and soft-deletion history (storage keys are excluded). model_import_elements.csv holds the validated IFC GlobalId/property index; the erection journal uses stable ifc:<GlobalId> keys. Imported IFC/GLB binary files are NOT included and must be backed up separately. Drawing register sets/sheets/revisions and documents are metadata only. PDFs, previews, receipts and other binary attachments are NOT backed up. No credentials, password hashes, API token hashes, webhook secrets, session data or OAuth identifiers are included. Users contain only id, name, email, title, phone, access type, role and active status.\r\n\r\nmanifest.json records generation time, acting administrator, available git commit and exported row counts per CSV group. CSVs are read from one consistent database snapshot. This is a portable data archive, NOT an automatic full-system restore image; restoring requires a reviewed import and separately backed-up binary files.\r\n`;
export const MAX_EXPORT_BYTES = 50 * 1024 * 1024;
export const MAX_TABLE_ROWS = 100_000;
export const MAX_TOTAL_ROWS = 500_000;
export class ExportSizeError extends Error {
  constructor() {
    super(
      "This export exceeds the safe limit (50 MiB CSV data, 100,000 rows per group or 500,000 total rows). Contact your administrator for a database-level backup."
    );
  }
}
export function assertExportSize(bytes: number, rows = 0) {
  if (bytes > MAX_EXPORT_BYTES || rows > MAX_TOTAL_ROWS)
    throw new ExportSizeError();
}

// Explicit selections, never SELECT * or discovery of auth/integration tables.
const columns = (value: string) => value.split(" ");
export const EXPORT_GROUPS = [
  {
    name: "daily_report_postings",
    table: "dailyReportPostings",
    columns: columns(
      "id reportId action requestId actorId reversesId recomputedAt recomputeAttempts recomputeError recomputeNextAttemptAt recomputeFailedAt snapshot createdAt"
    ),
    pageSize: 50,
  },
  {
    name: "report_schedule_runs",
    table: "reportScheduleRuns",
    columns: columns(
      "id scheduleId dueAt revision status attempts leaseUntil createdAt"
    ),
    pageSize: 100,
  },
  {
    name: "report_schedule_receipts",
    table: "reportScheduleReceipts",
    columns: columns(
      "id runId userId snapshotId notificationId status createdAt"
    ),
    pageSize: 100,
  },

  {
    name: "jobs",
    table: "projects",
    columns: columns(
      "id workspaceId code name description state projectType priority managerId calendarId startDate deadline plannedStart plannedFinish contractType contractValue budget totalTons totalPieces retainagePct noticeHours siteAddress progressMethod percentComplete projectedFinish projectedCost scheduleHealth costHealth plannedValue earnedValue actualCost lastForecastAt activeBaselineId createdBy createdAt updatedAt"
    ),
  },
  {
    name: "tasks_sequences",
    table: "tasks",
    columns: columns(
      "id projectId parentId sortOrder wbs name description kind isSummary status priority schedulingMode constraintType constraintDate startDate finishDate durationDays effortHours percentComplete actualStart actualFinish budgetCost location plannedTons plannedPieces erectedTons erectedPieces totalFloat isCritical constraintViolated projectedFinish scheduleHealth createdBy createdAt updatedAt"
    ),
  },
  {
    name: "dependencies",
    table: "taskDependencies",
    columns: columns("id predecessorId successorId type lagDays"),
  },
  {
    name: "assignments",
    table: "taskAssignments",
    columns: columns(
      "id taskId userId jobRoleId equipmentId companyId crewId allocationPct"
    ),
  },
  {
    name: "baselines_summary",
    table: "baselines",
    columns: columns(
      "id projectId name plannedStart plannedFinish budget createdBy createdAt"
    ),
    baseline: true,
  },
  {
    name: "deliveries",
    table: "deliveries",
    columns: columns(
      "id projectId sequenceTaskId loadNumber description fabricatorCompanyId needDate promisedDate shippedDate receivedDate tons pieces ticketNumber status shortageNotes createdBy createdAt updatedAt"
    ),
  },
  {
    name: "daily_reports",
    table: "dailyReports",
    columns: columns(
      "id projectId reportDate foremanId weather temperature workPerformed safetyNotes delayNotes status approvedBy approvedAt rejectReason createdBy createdAt updatedAt"
    ),
  },
  {
    name: "daily_report_crew",
    table: "dailyReportCrew",
    columns: columns(
      "id reportId userId workerName jobRoleId taskId stHours otHours"
    ),
  },
  {
    name: "daily_report_equipment",
    table: "dailyReportEquipment",
    columns: columns(
      "id reportId equipmentId operatingHours standbyHours cost"
    ),
  },
  {
    name: "daily_report_progress",
    table: "dailyReportProgress",
    columns: columns(
      "id reportId projectId taskId reportDate tons pieces note posted"
    ),
  },
  {
    name: "workflow_apps",
    table: "wfApps",
    columns: columns(
      "id key name pluralName description numberPrefix color icon scope allowTimeLogging scoreFormula dueDateLabel config sortOrder isActive createdAt"
    ),
  },
  {
    name: "workflow_states",
    table: "wfStates",
    columns: columns("id appId name category color sortOrder"),
  },
  {
    name: "workflow_transitions",
    table: "wfTransitions",
    columns: columns("id appId fromStateId toStateId name userAllowed"),
  },
  {
    name: "workflow_events",
    table: "wfEvents",
    columns: columns(
      "id itemId fromStateId toStateId userId comment isAuto createdAt"
    ),
  },
  {
    name: "workflow_items",
    table: "wfItems",
    columns: columns(
      "id appId projectId number title description stateId priority assigneeId requestorId responsibleParty dueDate stateEnteredAt slaDueAt slaAtRiskAt slaStatus costImpact scheduleImpactDays linkedTaskId linkedDeliveryId score closedAt createdBy createdAt updatedAt"
    ),
    fields: true,
  },
  {
    name: "workflow_field_definitions",
    table: "customFieldDefs",
    columns: columns(
      "id entityType key label fieldType options formula required isFinancial rollup colorRules projectType helpText showInList sortOrder isActive"
    ),
  },
  {
    name: "comments",
    table: "comments",
    columns: columns("id entityType entityId projectId userId body createdAt"),
  },
  {
    name: "time_entries",
    table: "timeEntries",
    columns: columns(
      "id userId projectId taskId wfItemId timeCodeId entryDate hours notes state source sourceId costAmount billAmount approvedBy approvals approvedAt rejectReason createdAt updatedAt"
    ),
  },
  {
    name: "time_entry_history",
    table: "timeEntryHistory",
    columns: columns(
      "id batchId action source entryId actorId actorName workerId workerName projectId projectLabel timeCodeId timeCodeName entryDate hoursBefore hoursAfter createdAt"
    ),
  },
  {
    name: "crew_roster",
    table: "crewRoster",
    columns: columns("id weekStart userId projectId createdBy createdAt"),
  },
  {
    name: "manpower_needs",
    table: "manpowerNeeds",
    columns: columns("id projectId day headcount updatedBy updatedAt"),
  },
  {
    name: "manpower_out",
    table: "manpowerOut",
    columns: columns("id userId day reason createdBy createdAt"),
  },
  {
    name: "expenses",
    table: "expenses",
    columns: columns(
      "id projectId userId expenseCodeId expenseDate description vendor amount quantity unit unitRate paidWith reportId billable costable state noReceiptReason approvedBy approvedAt rejectReason createdAt updatedAt"
    ),
  },
  {
    name: "expense_reports",
    table: "expenseReports",
    columns: columns(
      "id userId title purpose periodStart periodEnd advance submittedAt paidOn paidMethod paidRef paidBy createdAt updatedAt"
    ),
  },
  {
    name: "readiness_records",
    table: "readinessRecords",
    columns: columns(
      "id projectId kind ref status forecastDate actualDate linkType linkId notes createdBy createdAt updatedAt"
    ),
  },
  {
    name: "task_gates",
    table: "taskGates",
    columns: columns("id projectId taskId recordId createdAt"),
  },
  {
    name: "sov_lines",
    table: "sovLines",
    columns: columns(
      "id projectId section itemNo description scheduledValue createdAt updatedAt"
    ),
  },
  {
    name: "pay_apps",
    table: "payApps",
    columns: columns(
      "id projectId number periodTo applicationDate status retainagePct storedRetainagePct notes createdBy submittedBy submittedAt createdAt updatedAt"
    ),
  },
  {
    name: "pay_app_lines",
    table: "payAppLines",
    columns: columns("id payAppId sovLineId thisPeriod stored updatedAt"),
  },
  {
    name: "user_notes",
    table: "userNotes",
    columns: columns(
      "id userId projectId body pinned editedAt createdAt updatedAt"
    ),
  },
  {
    name: "time_codes",
    table: "timeCodes",
    columns: columns("id name billable multiplier isActive"),
  },
  {
    name: "expense_codes",
    table: "expenseCodes",
    columns: columns("id name billable costable unit rate isActive"),
  },
  {
    name: "companies",
    table: "companies",
    columns: columns(
      "id name type phone email address notes isActive createdAt"
    ),
  },
  {
    name: "contacts",
    table: "contacts",
    columns: columns("id companyId name title email phone"),
  },
  {
    name: "equipment",
    table: "equipment",
    columns: columns(
      "id name type capacity ownership vendorCompanyId hourlyRate standbyRate chargeBasis dailyRate weeklyRate monthlyRate quantity isActive"
    ),
  },
  {
    name: "crews",
    table: "crews",
    columns: columns("id name leadUserId createdBy createdAt updatedAt"),
  },
  {
    name: "crew_members",
    table: "crewMembers",
    columns: columns("id crewId userId createdAt"),
  },
  {
    name: "equipment_bookings",
    table: "equipmentBookings",
    columns: columns(
      "id equipmentId projectId taskId startDate endDate status operator notes createdBy createdAt updatedAt"
    ),
  },
  {
    name: "drawing_sets",
    table: "drawingSets",
    columns: columns(
      "id projectId number name kind description createdBy createdAt updatedAt"
    ),
  },
  {
    name: "drawing_sheets",
    table: "drawingSheets",
    columns: columns(
      "id projectId setId sheetNumber sheetKey title description sequenceTaskId status holdFrom holdReason holdRfiId ballInCourt sentDate returnedDate currentRev createdBy createdAt updatedAt"
    ),
  },
  {
    name: "drawing_revisions",
    table: "drawingRevisions",
    columns: columns(
      "id sheetId number state notes fileName size mimeType createdBy createdAt checkedBy checkedAt issuedBy issuedAt description revDate source readVia"
    ),
  },
  {
    name: "documents",
    table: "documents",
    columns: columns(
      "id projectId folderId entityType entityId name category sheetNumber currentRevision photoLocation photoRef photoNote takenAt latitude longitude isDeleted createdBy createdAt updatedAt"
    ),
  },
  {
    name: "document_folders",
    table: "documentFolders",
    columns: columns(
      "id projectId parentId name createdBy createdAt updatedAt"
    ),
  },
  {
    name: "model_reads",
    table: "modelReads",
    columns: columns(
      "id projectId sheetId rev page readerVersion data version readBy readAt updatedBy updatedAt"
    ),
    pageSize: 50,
  },
  {
    name: "model_jobs",
    table: "modelJobs",
    columns: columns("projectId data version updatedBy updatedAt"),
    // One row per job; legacy journals remain until their atomic lazy migration.
    orderKey: "projectId",
    pageSize: 5,
  },
  {
    name: "model_workspace_pieces",
    table: "modelWorkspacePieces",
    columns: columns("id projectId pieceKey state"),
    pageSize: 100,
  },
  {
    name: "model_workspace_events",
    table: "modelWorkspaceEvents",
    columns: columns("id projectId pieceKey event"),
    pageSize: 100,
  },
  {
    name: "tenant_invitations",
    table: "tenantInvitations",
    columns: columns(
      "id email roleKey projectId status expiresAt createdBy createdAt claimedName claimedEmail claimedAt approvedBy approvedAt revokedAt"
    ),
    pageSize: 100,
  },
  {
    name: "model_imports",
    table: "modelImports",
    columns: columns(
      "id projectId name format fileName sizeBytes sha256 status elementCount meta transform visible errorMessage version isDeleted createdBy updatedBy createdAt updatedAt"
    ),
    orderKey: "id",
    pageSize: 100,
  },
  {
    name: "model_import_elements",
    table: "modelImportElements",
    columns: columns(
      "id importId projectId guid ifcType name pieceMark profile material lengthFt weightLb storey cx cy cz"
    ),
    orderKey: "id",
    pageSize: 200,
  },
  {
    name: "bids",
    table: "wfItems",
    columns: columns(
      "id appId projectId number title description stateId priority assigneeId requestorId responsibleParty dueDate stateEnteredAt slaDueAt slaAtRiskAt slaStatus costImpact scheduleImpactDays linkedTaskId linkedDeliveryId score closedAt createdBy createdAt updatedAt"
    ),
    fields: true,
    bids: true,
  },
  {
    name: "reports",
    table: "reports",
    columns: columns(
      "id name description config ownerId isShared createdAt updatedAt"
    ),
  },
  {
    name: "dashboards",
    table: "dashboards",
    columns: columns(
      "id name ownerId isShared widgets description filters shareRoleIds templateKey createdAt updatedAt"
    ),
  },
  {
    name: "dashboard_templates",
    table: "dashboardTemplates",
    columns: columns(
      "id name description category widgets filters createdBy createdAt updatedAt"
    ),
  },
  { name: "users", table: "users", columns: [...USER_EXPORT_COLUMNS] },
] as const;

/** Stable paging key and page size per group (tables without an id column name their key). */
export function exportPaging(group: (typeof EXPORT_GROUPS)[number]) {
  return {
    orderKey: "orderKey" in group ? group.orderKey : "id",
    pageSize: "pageSize" in group ? group.pageSize : 500,
  };
}

/** Dynamic imports keep the CSV/manifest helpers completely database-independent in tests. */
export async function buildDataExportZip(generatedBy: ExportIdentity) {
  const [{ db }, schema, orm] = await Promise.all([
    import("../db"),
    import("../../drizzle/schema"),
    import("drizzle-orm"),
  ]);
  const d = await db();
  const generatedAt = new Date();
  const files: Record<string, Uint8Array> = {};
  const rowCounts: Record<string, number> = {};
  let bytes = 0;
  let rowsTotal = 0;
  const add = (name: string, text: string) => {
    const data = strToU8(text);
    bytes += data.length;
    assertExportSize(bytes, rowsTotal);
    files[name] = data;
  };
  await d.transaction(async tx => {
    // Read-only, repeatable-read snapshot: no locks and no mixed-era parent/child data.
    const appRows = await tx
      .select({ id: schema.wfApps.id, key: schema.wfApps.key })
      .from(schema.wfApps);
    const bidApp = appRows.find(app => app.key === "bid");
    const [fieldCount] = await tx
      .select({ n: orm.sql<number>`count(*)` })
      .from(schema.customFieldValues);
    if (Number(fieldCount.n) > MAX_TABLE_ROWS) throw new ExportSizeError();
    const [defCount] = await tx
      .select({ n: orm.sql<number>`count(*)` })
      .from(schema.customFieldDefs);
    if (Number(defCount.n) > MAX_TABLE_ROWS) throw new ExportSizeError();
    const defs = await tx
      .select({
        id: schema.customFieldDefs.id,
        entityType: schema.customFieldDefs.entityType,
        key: schema.customFieldDefs.key,
        fieldType: schema.customFieldDefs.fieldType,
      })
      .from(schema.customFieldDefs);
    const fieldDefs = defs.filter(
      def => def.entityType.startsWith("app:") && !SECRET_COLUMN.test(def.key)
    );
    const fieldName = (def: (typeof fieldDefs)[number]) =>
      `field.${def.id}.${def.key}`;
    const fieldsByItem = new Map<number, Record<string, unknown>>();
    const defsById = new Map(fieldDefs.map(def => [def.id, def]));
    let auxiliaryBytes = Buffer.byteLength(JSON.stringify(defs));
    assertExportSize(auxiliaryBytes);
    for (let offset = 0; offset < Number(fieldCount.n); offset += 500) {
      const values = await tx
        .select({
          defId: schema.customFieldValues.defId,
          entityId: schema.customFieldValues.entityId,
          entityType: schema.customFieldValues.entityType,
          value: schema.customFieldValues.value,
          numValue: schema.customFieldValues.numValue,
          textValue: schema.customFieldValues.textValue,
        })
        .from(schema.customFieldValues)
        .orderBy(schema.customFieldValues.id)
        .limit(500)
        .offset(offset);
      auxiliaryBytes += Buffer.byteLength(JSON.stringify(values));
      assertExportSize(auxiliaryBytes);
      for (const value of values) {
        const def = defsById.get(value.defId);
        if (!def || value.entityType !== def.entityType) continue;
        const row = fieldsByItem.get(value.entityId) ?? {};
        row[fieldName(def)] =
          ["number", "decimal", "currency", "formula"].includes(
            def.fieldType
          ) && value.numValue != null
            ? value.numValue
            : (value.value ?? value.textValue);
        fieldsByItem.set(value.entityId, row);
      }
    }
    for (const group of EXPORT_GROUPS) {
      const table = schema[group.table];
      const available = orm.getTableColumns(table);
      const outputColumns = selectExportColumns(
        Object.keys(available),
        group.columns
      );
      // A missing allowlisted column is a deployment mismatch; do not silently omit data.
      if (outputColumns.length !== group.columns.length)
        throw new Error(`Export schema mismatch: ${group.name}`);
      const selected: Record<
        string,
        | import("drizzle-orm/mysql-core").AnyMySqlColumn
        | import("drizzle-orm").SQL
      > = {};
      for (const key of outputColumns)
        selected[key] = (
          available as Record<
            string,
            import("drizzle-orm/mysql-core").AnyMySqlColumn
          >
        )[key];
      if ("baseline" in group) {
        selected.taskCount = orm.sql<number>`JSON_LENGTH(${schema.baselines.taskData})`;
        outputColumns.push("taskCount");
      }
      const where =
        "bids" in group
          ? bidApp
            ? orm.eq(schema.wfItems.appId, bidApp.id)
            : orm.sql`1 = 0`
          : undefined;
      const [count] = await tx
        .select({ n: orm.sql<number>`count(*)` })
        .from(table)
        .where(where);
      const n = Number(count.n);
      if (n > MAX_TABLE_ROWS) throw new ExportSizeError();
      rowsTotal += n;
      assertExportSize(bytes, rowsTotal);
      rowCounts[group.name] = n;
      const extra =
        "fields" in group
          ? fieldDefs
              .filter(def => !("bids" in group) || def.entityType === "app:bid")
              .map(fieldName)
              .sort()
          : [];
      const csvColumns = [...outputColumns, ...extra];
      const chunks: Uint8Array[] = [];
      const pushChunk = (text: string) => {
        const chunk = strToU8(text);
        bytes += chunk.length;
        assertExportSize(bytes, rowsTotal);
        chunks.push(chunk);
      };
      pushChunk(makeCsv([], csvColumns));
      // Small pages cap transient row memory, including large text/JSON fields.
      const { orderKey, pageSize } = exportPaging(group);
      for (let offset = 0; offset < n; offset += pageSize) {
        const batch = await tx
          .select(selected)
          .from(table)
          .where(where)
          .orderBy(
            (
              available as Record<
                string,
                import("drizzle-orm/mysql-core").AnyMySqlColumn
              >
            )[orderKey]
          )
          .limit(pageSize)
          .offset(offset);
        const flattened =
          "fields" in group
            ? batch.map(row => ({
                ...row,
                ...fieldsByItem.get(Number(row.id)),
              }))
            : batch;
        pushChunk(csvRows(flattened, csvColumns));
      }
      const file = new Uint8Array(
        chunks.reduce((sum, chunk) => sum + chunk.length, 0)
      );
      let offset = 0;
      for (const chunk of chunks) {
        file.set(chunk, offset);
        offset += chunk.length;
      }
      files[`${group.name}.csv`] = file;
    }
  }, EXPORT_TRANSACTION);
  let commit =
    process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT || null;
  if (!commit) {
    try {
      const { readFile } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      const head = (
        await readFile(resolve(process.cwd(), ".git/HEAD"), "utf8")
      ).trim();
      commit = head.startsWith("ref: ")
        ? (
            await readFile(
              resolve(process.cwd(), ".git", head.slice(5)),
              "utf8"
            )
          ).trim()
        : head;
    } catch {
      /* deployed archives may not contain git metadata */
    }
  }
  add(
    "manifest.json",
    JSON.stringify(
      makeManifest(generatedAt, generatedBy, rowCounts, commit),
      null,
      2
    ) + "\n"
  );
  add("README.txt", EXPORT_README);
  // Level 1 limits CPU cost while retaining a portable compressed ZIP.
  const zip = zipSync(files, { level: 1 });
  assertExportSize(zip.length);
  return { zip, generatedAt, rowCounts };
}
