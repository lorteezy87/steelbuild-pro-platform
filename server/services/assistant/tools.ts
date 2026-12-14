import { and, desc, eq } from "drizzle-orm";
import {
  documents,
  documentVersions,
  drawingRevisions,
  drawingSheets,
  modelWorkspacePieces,
} from "../../../drizzle/schema";
import { db } from "../../db";
import type { TrpcContext } from "../../_core/context";
import { requireJobModule } from "../../security/guard";
import { matchesSheet } from "@shared/drawingReview";
import { calculate } from "./calc";
import type { ClaudeTool, ServerTool } from "./claude";
import type { AssistantConfig } from "./config";
import { readStoredFileText } from "./files";
import {
  forget,
  LINK_RELATIONS,
  MEMORY_KINDS,
  MEMORY_SCOPES,
  remember,
  resolveWatch,
  type RememberInput,
} from "./memory";

type Ctx = TrpcContext & { user: NonNullable<TrpcContext["user"]> };
type Api = ReturnType<
  (typeof import("../../routers"))["appRouter"]["createCaller"]
>;
type Input = Record<string, unknown>;
type Run = (a: {
  ctx: Ctx;
  api: Api;
  input: Input;
  pid: () => number;
}) => Promise<unknown>;
type Lookup = {
  name: string;
  label: string;
  description: string;
  properties?: Record<string, unknown>;
  required?: string[];
  run: Run;
};

const job = {
  projectId: {
    type: "integer",
    description:
      "Job id (from list_jobs or the open job). Defaults to the open job.",
  },
};
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const LOG_TYPES = [
  "rfi",
  "submittal",
  "co",
  "delay",
  "backcharge",
  "delivery_issue",
  "safety",
  "punch",
  "risk",
  "ncr",
] as const;
const STAGES = [
  "delivered",
  "erected",
  "bolted",
  "welded",
  "inspected",
] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const int = (v: unknown, name: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`${name} must be a positive whole number`);
  return n;
};
const str = (v: unknown, max = 100) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
const day = (v: unknown, name: string) => {
  if (typeof v !== "string" || !DAY.test(v))
    throw new Error(`${name} must be a date as YYYY-MM-DD`);
  return v;
};
/** Monday of the week containing `iso` (or today, UTC, when omitted). */
function mondayOf(iso?: string) {
  const d = iso ? new Date(`${iso}T00:00:00Z`) : new Date();
  const utc = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  );
  utc.setUTCDate(utc.getUTCDate() - ((utc.getUTCDay() + 6) % 7));
  return utc.toISOString().slice(0, 10);
}
const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

async function pieceStates(ctx: Ctx, projectId: number, filter?: string) {
  await requireJobModule(ctx, projectId, "project.view");
  const rows = await (await db())
    .select()
    .from(modelWorkspacePieces)
    .where(eq(modelWorkspacePieces.projectId, projectId));
  const f = filter?.trim().toLowerCase();
  return rows
    .filter(r => !f || r.pieceKey.toLowerCase().includes(f))
    .map(r => ({
      pieceKey: r.pieceKey,
      stages: ((r.state as { stages?: Record<string, boolean> }).stages ??
        {}) as Record<string, boolean>,
    }));
}

async function erectionStatus(ctx: Ctx, projectId: number, filter?: string) {
  const pieces = await pieceStates(ctx, projectId, filter);
  const counts = Object.fromEntries(
    STAGES.map(s => [s, pieces.filter(p => p.stages[s]).length])
  );
  return {
    piecesWithRecords: pieces.length,
    milestones: counts,
    filter: filter?.trim().toLowerCase() ?? null,
    note: "Counts pieces that have at least one recorded milestone. This is the field checklist in Verification & erection; tons erected and schedule % come from approved daily reports (see job_schedule / job_financials).",
  };
}

/** Pieces at one milestone but not yet at another (e.g. erected, not bolted): the field punch list. */
async function erectionPieces(ctx: Ctx, projectId: number, input: Input) {
  const done = STAGES.includes(input.done as never)
    ? (input.done as string)
    : undefined;
  const notDone = STAGES.includes(input.notDone as never)
    ? (input.notDone as string)
    : undefined;
  if (!done && !notDone)
    throw new Error(
      "Give done and/or notDone (delivered, erected, bolted, welded, inspected)"
    );
  const all = await pieceStates(ctx, projectId, str(input.filter));
  const match = all.filter(
    p => (!done || p.stages[done]) && (!notDone || !p.stages[notDone])
  );
  return {
    done: done ?? null,
    notDone: notDone ?? null,
    count: match.length,
    of: all.length,
    pieces: match.slice(0, 150).map(p => p.pieceKey),
    listCut: match.length > 150 ? match.length - 150 : 0,
    note: "Only pieces with at least one recorded milestone are tracked; a piece nobody has marked yet is not in this list.",
  };
}

async function readDrawing(ctx: Ctx, projectId: number, input: Input) {
  await requireJobModule(ctx, projectId);
  const number = str(input.sheetNumber, 64);
  if (!number) throw new Error("sheetNumber is required (for example K3203)");
  const d = await db();
  const sheets = await d
    .select()
    .from(drawingSheets)
    .where(eq(drawingSheets.projectId, projectId));
  const wanted = number.toLowerCase().replace(/[\s-]/g, "");
  const sheet =
    sheets.find(
      s => s.sheetNumber.toLowerCase().replace(/[\s-]/g, "") === wanted
    ) ??
    sheets.find(s =>
      s.sheetNumber.toLowerCase().replace(/[\s-]/g, "").includes(wanted)
    );
  if (!sheet)
    return {
      found: false,
      note: `No sheet numbered "${number}" on this job. Use the drawings lookup to find the sheet number.`,
    };
  const revisions = await d
    .select()
    .from(drawingRevisions)
    .where(eq(drawingRevisions.sheetId, sheet.id))
    .orderBy(desc(drawingRevisions.number));
  const wantRev = input.revision == null ? null : Number(input.revision);
  const revision =
    wantRev == null
      ? revisions.find(r => r.fileKey)
      : revisions.find(r => r.number === wantRev);
  if (!revision?.fileKey)
    return {
      found: true,
      sheetNumber: sheet.sheetNumber,
      title: sheet.title,
      note:
        wantRev == null
          ? "No PDF is attached to any revision of this sheet."
          : `Revision ${wantRev} has no PDF attached.`,
    };
  const file = await readStoredFileText(
    revision.fileKey,
    revision.fileName ?? `${sheet.sheetNumber}.pdf`,
    revision.mimeType ?? "application/pdf",
    { pages: input.pages, search: str(input.search, 80) }
  );
  return {
    found: true,
    sheetNumber: sheet.sheetNumber,
    title: sheet.title,
    revision: revision.number,
    revisionState: revision.state,
    fileName: revision.fileName,
    ...file,
  };
}

async function readDocument(ctx: Ctx, input: Input) {
  const d = await db();
  const [doc] = await d
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.id, int(input.documentId, "documentId")),
        eq(documents.isDeleted, false)
      )
    )
    .limit(1);
  if (!doc)
    return {
      found: false,
      note: "Document not found. Use the documents lookup for ids.",
    };
  await requireJobModule(ctx, doc.projectId);
  const [version] = await d
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.documentId, doc.id))
    .orderBy(desc(documentVersions.uploadedAt), desc(documentVersions.id))
    .limit(1);
  if (!version)
    return { found: true, name: doc.name, note: "This document has no file." };
  const file = await readStoredFileText(
    version.fileKey,
    version.fileName,
    version.mimeType,
    { pages: input.pages, search: str(input.search, 80) }
  );
  return {
    found: true,
    name: doc.name,
    category: doc.category,
    revision: version.revision,
    fileName: version.fileName,
    ...file,
  };
}

/**
 * Read-only lookups over live data. Every one runs the app's own permission-checked procedure as the signed-in
 * user, so the assistant can never show more than that person could open themselves.
 */
const LOOKUPS: Lookup[] = [
  // ----- across jobs -----
  {
    name: "list_jobs",
    label: "Jobs",
    description:
      "List jobs the user can open: id, job number, name, status, percent complete, dates.",
    properties: { search: { type: "string" } },
    run: ({ api, input }) =>
      api.projects.list(
        str(input.search) ? { search: str(input.search)! } : undefined
      ),
  },
  {
    name: "portfolio",
    label: "Portfolio",
    description:
      "All jobs at once with schedule and cost health, percent complete, tons, key dates and what needs attention. Use for 'how are my jobs doing', comparisons and priorities across jobs.",
    run: ({ api }) => api.dashboard.portfolio(),
  },
  {
    name: "lookahead",
    label: "Look-ahead",
    description:
      "The look-ahead across jobs (or chosen jobs): upcoming tasks, deliveries and crew by week starting from a date (default: this week).",
    properties: {
      projectIds: { type: "array", items: { type: "integer" } },
      from: { type: "string", description: "YYYY-MM-DD" },
    },
    run: ({ api, input }) =>
      api.lookahead.get({
        ...(Array.isArray(input.projectIds) && input.projectIds.length
          ? {
              projectIds: input.projectIds
                .slice(0, 50)
                .map(v => int(v, "projectIds")),
            }
          : {}),
        ...(input.from ? { from: day(input.from, "from") } : {}),
      }),
  },
  {
    name: "my_work",
    label: "My work",
    description:
      "Tasks assigned to the user across jobs, with dates and status.",
    run: ({ api }) => api.tasks.mine(),
  },
  {
    name: "pending_approvals",
    label: "Approvals",
    description:
      "What is waiting for approval: daily reports, timesheets and expenses the user can decide.",
    run: async ({ api }) => {
      const part = async (load: () => Promise<unknown>) =>
        load().catch(e => ({
          unavailable:
            e instanceof Error ? e.message.slice(0, 120) : "no access",
        }));
      return {
        dailyReports: await part(() => api.daily.pending()),
        timesheets: await part(() => api.time.approvals()),
        expenses: await part(() => api.expenses.approvals()),
      };
    },
  },
  {
    name: "search_tasks",
    label: "Task search",
    description:
      "Find schedule tasks or sequences by name across jobs or within one job.",
    properties: { q: { type: "string" }, ...job },
    required: ["q"],
    run: ({ api, input }) =>
      api.tasks.search({
        q: str(input.q) ?? "",
        ...(input.projectId
          ? { projectId: int(input.projectId, "projectId") }
          : {}),
        leavesOnly: false,
        limit: 40,
      }),
  },
  {
    name: "crew_workload",
    label: "Crew workload",
    description:
      "Crew loading by week across jobs: who is assigned where and where people are over- or under-booked.",
    properties: {
      weekStart: {
        type: "string",
        description:
          "A date in the first week, YYYY-MM-DD (default: this week).",
      },
      weeks: { type: "integer", description: "1-12, default 6" },
    },
    run: ({ api, input }) =>
      api.resources.workload({
        weekStart: mondayOf(
          input.weekStart ? day(input.weekStart, "weekStart") : undefined
        ),
        weeks: Math.min(12, Math.max(1, Number(input.weeks) || 6)),
      }),
  },
  {
    name: "equipment_calendar",
    label: "Equipment",
    description:
      "Equipment bookings (cranes, lifts, welders) across jobs or for one job between two dates (default: the next 4 weeks), and booking conflicts.",
    properties: { from: { type: "string" }, to: { type: "string" }, ...job },
    run: async ({ api, input }) => {
      const from = input.from
        ? day(input.from, "from")
        : new Date().toISOString().slice(0, 10);
      const to = input.to ? day(input.to, "to") : addDays(from, 28);
      const calendar = await api.equipmentCal.calendar({
        from,
        to,
        ...(input.projectId
          ? { projectId: int(input.projectId, "projectId") }
          : {}),
      });
      const conflicts = await api.resources
        .equipmentConflicts()
        .catch(() => "not available");
      return { from, to, calendar, conflicts };
    },
  },
  {
    name: "company_profile",
    label: "Company",
    description:
      "The company's own details: name, address, phone, license. Use for letterheads and signatures in drafts.",
    run: ({ api }) => api.company.profile(),
  },

  // ----- one job -----
  {
    name: "job_overview",
    label: "Job overview",
    description:
      "One job's header: status, dates, percent complete, contract type, schedule and cost health, companies (GC, fabricator, detailer, engineer).",
    properties: job,
    run: ({ api, pid }) => api.projects.get({ id: pid() }),
  },
  {
    name: "job_team",
    label: "Job team",
    description: "People assigned to the job and their roles.",
    properties: job,
    run: ({ api, pid }) => api.projects.team({ projectId: pid() }),
  },
  {
    name: "job_financials",
    label: "Financials",
    description:
      "One job's financial summary: contract, change orders, costs by type, labor by code and person, equipment and rentals, forecast, unpriced labor. Requires financial access.",
    properties: job,
    run: ({ api, pid }) => api.financials.summary({ projectId: pid() }),
  },
  {
    name: "schedule_of_values",
    label: "Schedule of values",
    description:
      "The job's schedule of values (lines, scheduled values, billed to date, balance) and its list of pay applications with amounts due. Requires financial access.",
    properties: job,
    run: ({ api, pid }) => api.sov.get({ projectId: pid() }),
  },
  {
    name: "pay_application",
    label: "Pay application",
    description:
      "One pay application in full: G703-style continuation sheet per SOV line and the nine-line summary (retainage, previous certificates, current payment due). Get the id from schedule_of_values.",
    properties: { payAppId: { type: "integer" } },
    required: ["payAppId"],
    run: ({ api, input }) =>
      api.sov.app({ payAppId: int(input.payAppId, "payAppId") }),
  },
  {
    name: "job_expenses",
    label: "Expenses",
    description: "Expenses charged to the job. Requires financial access.",
    properties: job,
    run: ({ api, pid }) => api.expenses.byProject({ projectId: pid() }),
  },
  {
    name: "job_schedule",
    label: "Schedule",
    description:
      "One job's schedule tasks and sequences: names, dates, percent complete, planned and erected tons.",
    properties: job,
    run: ({ api, pid }) => api.tasks.list({ projectId: pid() }),
  },
  {
    name: "task_detail",
    label: "Task",
    description:
      "One schedule task in full: dependencies, assignments, checklist, notes. Get the id from job_schedule or search_tasks.",
    properties: { id: { type: "integer" } },
    required: ["id"],
    run: ({ api, input }) => api.tasks.get({ id: int(input.id, "id") }),
  },
  {
    name: "baselines",
    label: "Baselines",
    description:
      "The job's saved schedule baselines; pass baselineId to compare the current schedule against one (slipped dates, added and removed tasks).",
    properties: { ...job, baselineId: { type: "integer" } },
    run: ({ api, input, pid }) =>
      input.baselineId
        ? api.baselines.compare({
            projectId: pid(),
            baselineId: int(input.baselineId, "baselineId"),
          })
        : api.baselines.list({ projectId: pid() }),
  },
  {
    name: "job_tons",
    label: "Tons",
    description: "Planned, delivered and erected tons for the job over time.",
    properties: job,
    run: ({ api, pid }) => api.dashboard.jobTons({ projectId: pid() }),
  },
  {
    name: "erection_status",
    label: "Erection status",
    description:
      "Counts of tracked pieces by milestone (delivered, erected, bolted, welded, inspected) from Verification & erection, with optional text filter on the piece key (e.g. 'stair-2').",
    properties: { ...job, filter: { type: "string" } },
    run: ({ ctx, input, pid }) => erectionStatus(ctx, pid(), str(input.filter)),
  },
  {
    name: "erection_pieces",
    label: "Erection pieces",
    description:
      "List the pieces at one milestone and/or not at another, e.g. done=erected, notDone=bolted for the bolt-up punch list. Optional text filter on the piece key.",
    properties: {
      ...job,
      done: { type: "string", enum: [...STAGES] },
      notDone: { type: "string", enum: [...STAGES] },
      filter: { type: "string" },
    },
    run: ({ ctx, input, pid }) => erectionPieces(ctx, pid(), input),
  },
  {
    name: "daily_reports",
    label: "Daily reports",
    description:
      "Recent daily reports for a job: date, status, crew hours, weather, notes.",
    properties: job,
    run: ({ api, pid }) => api.daily.list({ projectId: pid() }),
  },
  {
    name: "daily_report",
    label: "Daily report",
    description:
      "One daily report in full: crew lines, equipment, production, notes.",
    properties: { id: { type: "integer" } },
    required: ["id"],
    run: ({ api, input }) => api.daily.get({ id: int(input.id, "id") }),
  },
  {
    name: "deliveries",
    label: "Deliveries",
    description: "The job's deliveries: dates, loads, status.",
    properties: job,
    run: ({ api, pid }) => api.deliveries.list({ projectId: pid() }),
  },
  {
    name: "lift_plans",
    label: "Lift plans",
    description:
      "The job's lift plans; pass id for one plan in full (crane, picks, weights, radii, status).",
    properties: { ...job, id: { type: "integer" } },
    run: ({ api, input, pid }) =>
      input.id
        ? api.lifts.get({ id: int(input.id, "id") })
        : api.lifts.list({ projectId: pid() }),
  },
  {
    name: "log_summary",
    label: "Logs",
    description:
      "Open and overdue counts for every log on the job (RFIs, submittals, change orders, delays, NCRs, punch, safety, risks).",
    properties: job,
    run: ({ api, pid }) => api.wf.summary({ projectId: pid() }),
  },
  {
    name: "log_items",
    label: "Logs",
    description:
      "Log items for a job by type: rfi, submittal, co (change order), delay, backcharge, delivery_issue, safety, punch, risk, ncr.",
    properties: {
      ...job,
      appKey: { type: "string", enum: [...LOG_TYPES] },
      includeClosed: { type: "boolean" },
    },
    required: ["appKey"],
    run: ({ api, input, pid }) =>
      api.wf.list({
        appKey: String(input.appKey),
        projectId: pid(),
        includeClosed: input.includeClosed === true,
      }),
  },
  {
    name: "log_item",
    label: "Log item",
    description:
      "One log item in full (an RFI, submittal, change order, NCR...): every field, history and status. Get the id from log_items.",
    properties: { id: { type: "integer" } },
    required: ["id"],
    run: ({ api, input }) => api.wf.get({ id: int(input.id, "id") }),
  },
  {
    name: "comments",
    label: "Comments",
    description: "The comment thread on one record.",
    properties: {
      entityType: {
        type: "string",
        enum: ["project", "task", "logItem", "dailyReport"],
      },
      entityId: { type: "integer" },
    },
    required: ["entityType", "entityId"],
    run: ({ api, input }) =>
      api.collab.comments({
        entityType: String(input.entityType) as never,
        entityId: int(input.entityId, "entityId"),
      }),
  },
  {
    name: "activity",
    label: "Activity",
    description:
      "Recent activity (who changed what, when) on one job, or across the user's jobs when no job is given.",
    properties: { ...job, limit: { type: "integer" } },
    run: ({ api, input }) =>
      api.collab.activity({
        ...(input.projectId
          ? { projectId: int(input.projectId, "projectId") }
          : {}),
        limit: Math.min(100, Math.max(1, Number(input.limit) || 40)),
      }),
  },

  // ----- drawings and documents -----
  {
    name: "drawings",
    label: "Drawings",
    description:
      "The job's drawing register: sheet numbers, titles, current revision and state, holds. Optional search on number or title.",
    properties: { ...job, search: { type: "string" } },
    run: async ({ api, input, pid }) => {
      const reg = await api.drawings.register({ projectId: pid() });
      const q = str(input.search)?.toLowerCase() ?? "";
      const sheets = (
        (reg as { sheets?: Array<Record<string, unknown>> }).sheets ?? []
      ).filter(
        s =>
          !q ||
          `${s.sheetNumber ?? ""} ${s.title ?? ""}`.toLowerCase().includes(q)
      );
      return { sheetCount: sheets.length, sheets };
    },
  },
  {
    name: "drawing_reviews",
    label: "Drawing reviews",
    description:
      "Saved drawing reviews on the job (run from Drawings → Assistant review): which sheets were read, findings with sheet/detail references, severity, suggested RFIs and which were drafted into the RFI log. Without reviewId: the list of reviews. With reviewId: that review's findings. With sheetNumber: findings about that sheet across reviews. You cannot start a review or create RFIs; tell the user to use Drawings → Assistant review.",
    properties: {
      ...job,
      reviewId: { type: "integer" },
      sheetNumber: { type: "string" },
    },
    run: async ({ api, input, pid }) => {
      if (input.reviewId != null)
        return api.assistant.review.get({
          id: int(input.reviewId, "reviewId"),
        });
      const reviews = await api.assistant.review.list({ projectId: pid() });
      const sheet = str(input.sheetNumber, 64);
      if (sheet)
        return reviews.flatMap(r =>
          r.findings
            .filter(f => matchesSheet(f, sheet))
            .map(f => ({ reviewId: r.id, reviewedAt: r.createdAt, ...f }))
        );
      return reviews.map(r => ({
        id: r.id,
        title: r.title,
        createdAt: r.createdAt,
        by: r.userName,
        summary: r.summary,
        sheets: r.sheets.map(
          x => `${x.sheetNumber} R${x.revision ?? "?"} (${x.mode})`
        ),
        counts: r.counts,
      }));
    },
  },
  {
    name: "drawing_history",
    label: "Drawing history",
    description:
      "Revision and issue history of one drawing sheet. Get the sheet id from drawings.",
    properties: { sheetId: { type: "integer" } },
    required: ["sheetId"],
    run: ({ api, input }) =>
      api.drawings.history({
        kind: "drawingSheet",
        id: int(input.sheetId, "sheetId"),
      }),
  },
  {
    name: "read_drawing",
    label: "Read drawing",
    description:
      "Read the TEXT on a drawing sheet's PDF (notes, piece marks, material callouts, dimensions written as text, title block). Finds the sheet by number on the job. A sheet is usually one page: read it whole (no `search`) and look through the text yourself. Use `search` only for an exact piece mark. The text comes out in rough reading order with fractions split up, so treat sizes as leads to confirm on the sheet. Cannot see linework or scanned images.",
    properties: {
      ...job,
      sheetNumber: { type: "string" },
      revision: {
        type: "integer",
        description: "Default: the newest revision with a PDF.",
      },
      pages: { type: "string" },
      search: { type: "string" },
    },
    required: ["sheetNumber"],
    run: ({ ctx, input, pid }) => readDrawing(ctx, pid(), input),
  },
  {
    name: "documents",
    label: "Documents",
    description:
      "The job's documents (contracts, specs, erection drawings, crane plans, correspondence, photos): id, name, category, revision, file name. Optional search on the name.",
    properties: {
      ...job,
      search: { type: "string" },
      category: { type: "string" },
    },
    run: async ({ api, input, pid }) => {
      const q = str(input.search)?.toLowerCase() ?? "";
      const docs = await api.collab.documents({
        projectId: pid(),
        ...(str(input.category, 32)
          ? { category: str(input.category, 32)! }
          : {}),
      });
      return docs
        .filter(
          doc =>
            !q ||
            `${doc.name} ${doc.latest?.fileName ?? ""}`
              .toLowerCase()
              .includes(q)
        )
        .map(doc => ({
          id: doc.id,
          name: doc.name,
          category: doc.category,
          revision: doc.currentRevision,
          fileName: doc.latest?.fileName,
          sizeBytes: doc.latest?.size,
          uploadedAt: doc.latest?.uploadedAt,
          versions: doc.versions.length,
        }));
    },
  },
  {
    name: "read_document",
    label: "Read document",
    description:
      "Read the TEXT of one job document (PDF, spreadsheet or text file): contract clauses, spec sections, letters, schedules. Use `search` to find a clause or term in a long file, or `pages`. Get documentId from documents. Scanned PDFs have no readable text.",
    properties: {
      documentId: { type: "integer" },
      pages: { type: "string" },
      search: { type: "string" },
    },
    required: ["documentId"],
    run: ({ ctx, input }) => readDocument(ctx, input),
  },
  {
    name: "my_notes",
    label: "My notes",
    description:
      "The user's own running notes (private to them): dated entries they wrote on a job or as general notes. Use for 'what did I note about…', and check it when asked for a job's status or what is outstanding. Omit projectId for notes across all jobs; `general: true` for notes not tied to a job.",
    properties: {
      projectId: { type: "integer" },
      general: { type: "boolean" },
      search: { type: "string" },
    },
    run: async ({ ctx, input }) => {
      const { listNotes } = await import("../../routers/notes");
      const { notes, more } = await listNotes(ctx, {
        projectId:
          input.general === true
            ? null
            : input.projectId == null
              ? undefined
              : int(input.projectId, "projectId"),
        search: str(input.search),
        limit: 60,
      });
      return {
        count: notes.length,
        more,
        notes: notes.map(n => ({
          id: n.id,
          job: n.projectCode ? `${n.projectCode} ${n.projectName}` : "General",
          pinned: n.pinned || undefined,
          written: n.createdAt,
          edited: n.editedAt ?? undefined,
          body: n.body,
        })),
      };
    },
  },

  // ----- utilities -----
  {
    name: "calculate",
    label: "Calculator",
    description:
      "Evaluate arithmetic exactly: + - * / ^ %, parentheses, round(x; places), sum(a; b; c), min, max, avg, sqrt. Arguments are separated by semicolons. Use it for totals, percentages, markups, tons and unit conversions instead of mental math.",
    properties: { expression: { type: "string" } },
    required: ["expression"],
    run: async ({ input }) => ({
      expression: String(input.expression),
      result: calculate(String(input.expression ?? "")),
    }),
  },
];

/**
 * How much of a lookup's result reaches the model. Narrative fields (daily report work performed, delay notes,
 * RFI questions, task notes) are the substance of most drafts, so they are kept far longer than before; a
 * single record (one report, one RFI) keeps its text nearly whole. Long lists come a page at a time.
 */
export const FIELD_MAX_STRING = 1500;
export const RECORD_MAX_STRING = 8000;
export const RESULT_MAX_CHARS = 32_000;
export const PAGE_SIZE = 60;
/** One record in full: its text fields are the answer. */
const RECORD = new Set([
  "task_detail",
  "daily_report",
  "log_item",
  "comments",
  "lift_plans",
  "pay_application",
  "drawing_reviews",
]);
/** Lookups that never return a long list, or page their own way (`pages` of a file). */
const UNPAGED = new Set([
  "read_drawing",
  "read_document",
  "calculate",
  "company_profile",
  "job_overview",
]);
const PAGE_PROPERTY = {
  type: "integer",
  description: `Page of a long list (${PAGE_SIZE} rows a page), from 1. A result that has more pages says so in _page.`,
};

/**
 * Cut a long list to one page and say how many pages there are: the list itself when the result is a list,
 * or each long list of a result object (e.g. a register's sheets).
 */
export function pageOf(value: unknown, pageInput?: unknown): unknown {
  const want = Math.max(1, Math.floor(Number(pageInput) || 1));
  const cut = (list: unknown[]) => {
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    const page = Math.min(want, pages);
    return {
      rows: list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      info: {
        page,
        pages,
        total: list.length,
        ...(page < pages
          ? { next: `More rows: call again with page ${page + 1}.` }
          : {}),
      },
    };
  };
  if (Array.isArray(value)) {
    if (value.length <= PAGE_SIZE && want === 1) return value;
    const { rows, info } = cut(value);
    return { _page: info, rows };
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const entries = Object.entries(value as Record<string, unknown>);
    const long = entries.filter(
      ([, v]) => Array.isArray(v) && v.length > PAGE_SIZE
    );
    if (!long.length) return value;
    const out: Record<string, unknown> = {};
    const info: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      if (Array.isArray(v) && v.length > PAGE_SIZE) {
        const c = cut(v);
        out[k] = c.rows;
        info[k] = c.info;
      } else out[k] = v;
    }
    return { _page: long.length === 1 ? info[long[0][0]] : info, ...out };
  }
  return value;
}

const MEMORY_TOOLS: ClaudeTool[] = [
  {
    name: "remember",
    description:
      "Save a note to memory. Call ONLY when the user explicitly asks you to remember, note, save or watch something, or plainly states a standing preference or decision. Never save numbers that live in the app (tons, dates, costs, rates), and never save guesses. To change an existing note, pass its id as supersedesId.",
    input_schema: obj(
      {
        kind: { type: "string", enum: [...MEMORY_KINDS] },
        scope: {
          type: "string",
          enum: [...MEMORY_SCOPES],
          description:
            "user = private to this person; job = everyone on that job; company = everyone (admin only).",
        },
        body: {
          type: "string",
          description:
            "One or two plain sentences, written so it makes sense on its own later.",
        },
        projectId: { type: "integer" },
        dueDate: {
          type: "string",
          description:
            "Watch items only: YYYY-MM-DD to send an in-app reminder.",
        },
        supersedesId: { type: "integer" },
        links: {
          type: "array",
          items: obj(
            {
              relation: {
                type: "string",
                enum: LINK_RELATIONS.filter(r => r !== "supersedes"),
              },
              targetId: { type: "string" },
            },
            ["relation", "targetId"]
          ),
        },
      },
      ["kind", "scope", "body"]
    ),
  },
  {
    name: "resolve_watch",
    description:
      "Mark a watch item done. Only when the user says it is done or no longer needed.",
    input_schema: obj({ id: { type: "integer" } }, ["id"]),
  },
  {
    name: "forget",
    description:
      "Permanently delete a memory note. Only when the user asks to forget or delete it.",
    input_schema: obj({ id: { type: "integer" } }, ["id"]),
  },
];

/** The read-only lookups on their own, without the memory actions. The MCP endpoint (server/api/mcp.ts) offers a subset of these. */
export const LOOKUP_TOOLS: ClaudeTool[] = LOOKUPS.map(t => ({
  name: t.name,
  description: t.description,
  input_schema: obj(
    UNPAGED.has(t.name)
      ? (t.properties ?? {})
      : { ...(t.properties ?? {}), page: PAGE_PROPERTY },
    t.required ?? []
  ),
}));

/** Lookups over live job data, file reading, a calculator, plus the three memory actions. Nothing here changes job records. */
export const TOOLS: ClaudeTool[] = [...LOOKUP_TOOLS, ...MEMORY_TOOLS];

export const WEB_SEARCH_LABEL = "Web search";
export const TOOL_LABELS: Record<string, string> = {
  ...Object.fromEntries(LOOKUPS.map(t => [t.name, t.label])),
  remember: "Saved to memory",
  resolve_watch: "Watch item resolved",
  forget: "Deleted from memory",
  web_search: WEB_SEARCH_LABEL,
};

/**
 * The tool list for one request. Web search is run by the provider; the last entry carries the cache marker so
 * the whole (unchanging) list is cached between requests.
 */
export function requestTools(
  c: Pick<AssistantConfig, "webSearch" | "webSearchMaxUses">,
  timezone?: string
): Array<ClaudeTool | ServerTool> {
  const list: Array<ClaudeTool | ServerTool> = [...TOOLS];
  if (c.webSearch)
    list.push({
      type: "web_search_20250305",
      name: "web_search",
      max_uses: c.webSearchMaxUses,
      ...(timezone
        ? { user_location: { type: "approximate", timezone, country: "US" } }
        : {}),
    });
  const last = list.length - 1;
  list[last] = { ...list[last], cache_control: { type: "ephemeral" } } as
    | ClaudeTool
    | ServerTool;
  return list;
}

/** Keep tool results small: long lists are cut with a count of what was left out, long strings shortened. */
export function shrink(value: unknown, depth = 0, maxString = 400): unknown {
  if (value == null || typeof value === "number" || typeof value === "boolean")
    return value;
  if (typeof value === "string")
    return value.length > maxString
      ? `${value.slice(0, maxString)}… (${value.length - maxString} more characters)`
      : value;
  if (value instanceof Date) return value.toISOString();
  if (depth > 6) return "(nested data omitted)";
  if (Array.isArray(value)) {
    const max = depth <= 1 ? PAGE_SIZE : 40;
    const out = value.slice(0, max).map(v => shrink(v, depth + 1, maxString));
    return value.length > max
      ? [
          ...out,
          {
            _omitted: value.length - max,
            _note: "list cut; narrow the question or use a search/filter",
          },
        ]
      : out;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (
        v === null ||
        v === undefined ||
        /url$|Url$|fileKey|thumbnail|geometry|passwordHash|openId/.test(k)
      )
        continue;
      out[k] = shrink(v, depth + 1, maxString);
    }
    return out;
  }
  return String(value);
}
export function toResultText(
  value: unknown,
  max = 16_000,
  maxString = 400
): string {
  const text = JSON.stringify(shrink(value, 0, maxString));
  return text.length > max
    ? `${text.slice(0, max)}… (result cut at ${max} characters; ask a narrower question)`
    : text;
}

/** File text and piece lists are the answer itself, so they are not shortened like ordinary fields. */
const LONG_TEXT = new Set([
  "read_drawing",
  "read_document",
  "erection_pieces",
  "my_notes",
]);

/** Run one tool call as the signed-in user. Every lookup goes through the app's own permission-checked procedures. */
export async function runTool(
  ctx: Ctx,
  name: string,
  input: Input,
  openProjectId: number | null,
  /** Applied to a lookup's result before it is turned into text (the MCP endpoint removes money here). */
  transform?: (value: unknown) => unknown
): Promise<{
  text: string;
  isError: boolean;
  saved?: { id: number; body: string };
}> {
  try {
    const lookup = LOOKUPS.find(t => t.name === name);
    if (lookup) {
      const { appRouter } = await import("../../routers");
      const api = appRouter.createCaller(ctx);
      const pid = () => int(input.projectId ?? openProjectId, "projectId");
      const raw = await lookup.run({ ctx, api, input, pid });
      const value = pageOf(transform ? transform(raw) : raw, input.page);
      return {
        text: LONG_TEXT.has(name)
          ? toResultText(value, 18_000, 15_000)
          : RECORD.has(name)
            ? toResultText(value, RESULT_MAX_CHARS, RECORD_MAX_STRING)
            : toResultText(value, RESULT_MAX_CHARS, FIELD_MAX_STRING),
        isError: false,
      };
    }
    switch (name) {
      case "remember": {
        const r = await remember(ctx, {
          ...(input as unknown as RememberInput),
          projectId:
            (input.projectId as number | undefined) ??
            (input.scope === "job" ? openProjectId : null),
          source: "stated",
        });
        return r.ok
          ? {
              text: JSON.stringify({
                saved: true,
                id: r.id,
                superseded: r.superseded,
              }),
              isError: false,
              saved: { id: r.id, body: String(input.body).slice(0, 600) },
            }
          : {
              text: JSON.stringify({ saved: false, reason: r.reason }),
              isError: true,
            };
      }
      case "resolve_watch": {
        const r = await resolveWatch(ctx, int(input.id, "id"));
        return { text: JSON.stringify(r), isError: !r.ok };
      }
      case "forget": {
        const r = await forget(ctx, int(input.id, "id"));
        return { text: JSON.stringify(r), isError: !r.ok };
      }
      default:
        return { text: `Unknown tool ${name}`, isError: true };
    }
  } catch (e) {
    // Permission and not-found errors come back as plain text the model can relay; nothing is retried.
    return {
      text: `Lookup failed: ${e instanceof Error ? e.message.slice(0, 300) : "unknown error"}`,
      isError: true,
    };
  }
}
