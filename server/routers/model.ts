import { createHash } from "node:crypto";
import {
  migrateModelHistory,
  loadWorkspace,
  saveWorkspaceRecord,
  historyPage,
  originalStageDates,
  carriedStage,
} from "../services/modelHistory";
import type { Stage } from "../../shared/workspace";
import {
  workspaceSchema,
  workspaceActionSchema,
  appendWorkspaceEvent,
  recordCurrent,
} from "../../shared/workspace";
import {
  buildWorkspaceCatalog,
  evidenceIsCurrent,
} from "../../client/src/features/model/workspaceModel";
import {
  MD,
  type ReadRec,
  type SheetLite,
} from "../../client/src/features/model/domain";
import { stairFlightsSchema } from "../../shared/stairs";
import { stairSetDraftSchema } from "../../shared/stairSet";
import { stairProfileSetSchema } from "../../shared/stairProfiles";
import { autoPlanSchema } from "../../shared/autoModel";
/**
 * Model: framing read from the drawings (modules/model in SteelBuild). One read per sheet revision page holds the
 * pieces the reader found (all "needs review" until an editor accepts, fixes or rejects them), the page's grids,
 * columns, labels it couldn't place, other views it set aside, and the level / top of steel. Per-job settings hold
 * the lift allowance, base elevation and joist weights.
 *
 * The reader runs in the browser; the server validates and stores what it produced. Saves carry the identity and
 * version they were based on, so deletion/recreation and concurrent reviews cannot silently overwrite a read.
 * Viewing: project.view. Reading, reviewing and settings: project.edit (editors), as in SteelBuild.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, gt, asc, desc } from "drizzle-orm";
import { z } from "zod";
import {
  documents,
  drawingRevisions,
  drawingSheets,
  modelJobs,
  modelWorkspacePieces,
  modelWorkspaceEvents,
  modelWorkspaceReceipts,
  modelReads,
  projects,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db, type Db } from "../db";
import { hasPriv, requireJobModule } from "../security/guard";
import { logActivity } from "../services/events";
import { bad, notFound, zId } from "./_util";
import { guidOfImportKey } from "../../shared/modelImport";
import { loadImportedPieces } from "../services/modelImports";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const num = (lo: number, hi: number) => z.number().finite().min(lo).max(hi);
const line = z.tuple([
  num(-1e5, 1e5),
  num(-1e5, 1e5),
  num(-1e5, 1e5),
  num(-1e5, 1e5),
]);
const str = (max: number) => z.string().max(max);
export const PIECE_STATES = ["auto", "ok", "edit", "add", "no"] as const;

const piece = z.object({
  id: str(40).min(1),
  k: z.enum(["beam", "joist"]).default("beam"),
  mark: str(24).default(""),
  size: str(30).default(""),
  a: line,
  len: num(0, 1000).default(0),
  ends: z
    .array(z.array(str(40).nullable()).max(6))
    .max(2)
    .default([]),
  via: z.enum(["", "leader", "hand"]).default(""),
  st: z.enum(PIECE_STATES).default("auto"),
  by: z.number().int().optional(),
  at: str(30).optional(),
  note: str(200).optional(),
  /** the drawing's description of the piece (FRAME, ANGLE ASM, PURLIN …) */
  desc: str(32).optional(),
});

export const readData = z.object({
  w: num(0, 1e5),
  h: num(0, 1e5),
  /** page units per foot (0: scale not found) and the scale as printed */
  ppf: num(0, 1e4).default(0),
  sl: str(40).default(""),
  lvl: str(30).default(""),
  lvlBy: z.enum(["", "read", "hand"]).default(""),
  /** top of steel, feet; null when not known (blank is not zero) */
  tos: num(-2000, 20000).nullable().default(null),
  tosBy: z.enum(["", "read", "hand"]).default(""),
  grids: z
    .array(z.object({ n: str(12).min(1), a: line }))
    .max(120)
    .default([]),
  pcs: z.array(piece).max(700).default([]),
  cols: z
    .array(
      z.object({
        mark: str(24),
        size: str(30),
        x: num(-1e5, 1e5),
        y: num(-1e5, 1e5),
        desc: str(32).optional(),
      })
    )
    .max(300)
    .default([]),
  left: z
    .array(
      z.object({
        label: str(30),
        k: z.enum(["beam", "joist"]).default("beam"),
        mark: str(24),
        x: num(-1e5, 1e5),
        y: num(-1e5, 1e5),
        note: str(60).default(""),
        desc: str(32).optional(),
      })
    )
    .max(400)
    .default([]),
  aside: z
    .array(
      z.object({
        label: str(30),
        mark: str(24),
        view: str(60),
        desc: str(32).optional(),
      })
    )
    .max(100)
    .default([]),
});
export type ReadData = z.infer<typeof readData>;

export const jobData = z.object({
  workspace: workspaceSchema.optional(),
  stairSet: stairSetDraftSchema.optional(),
  stairProfiles: stairProfileSetSchema.optional(),
  auto: autoPlanSchema.optional(),
  stairs: stairFlightsSchema.optional(),
  /** lift allowance on bare steel, % */
  allow: num(0, 50).default(0),
  /** base elevation, feet (null: not set) */
  base: num(-2000, 20000).nullable().default(null),
  /** joist weights from the supplier's joist list: lb per piece by mark */
  jw: z
    .array(z.object({ mark: str(24).min(1), lb: num(0, 1e6) }))
    .max(1000)
    .default([]),
});

const isDup = (e: unknown) => {
  const err = e as {
    code?: string;
    cause?: { code?: string };
    message?: string;
  };
  return (
    err?.code === "ER_DUP_ENTRY" ||
    err?.cause?.code === "ER_DUP_ENTRY" ||
    /Duplicate entry/.test(err?.message ?? "")
  );
};
const readConflict = () => {
  throw new TRPCError({
    code: "CONFLICT",
    message: "Someone else changed this read — reload",
  });
};
const settingsConflict = () => {
  throw new TRPCError({
    code: "CONFLICT",
    message: "Someone changed these settings meanwhile — reload and try again",
  });
};

/** Same lock order as Drawings, so discard/removal cannot race an artifact write. */
/** The job's current piece catalog (drawing reads, stair builder, imported IFC pieces for `keys`), keyed by piece key. */
export async function jobCatalog(
  tx: Tx,
  projectId: number,
  data: z.infer<typeof jobData>,
  keys: string[]
) {
  const sheets = await tx
    .select()
    .from(drawingSheets)
    .where(eq(drawingSheets.projectId, projectId));
  const revs = sheets.length
    ? await tx
        .select()
        .from(drawingRevisions)
        .where(
          inArray(
            drawingRevisions.sheetId,
            sheets.map(s => s.id)
          )
        )
    : [];
  const lite: SheetLite[] = sheets.map(s => ({
    id: s.id,
    sheet: s.sheetNumber,
    title: s.title,
    seq: s.sequenceTaskId ? String(s.sequenceTaskId) : "",
    revs: revs
      .filter(r => r.sheetId === s.id)
      .map(r => ({
        identity:
          r.fileKey || r.url || r.previewKey || r.previewUrl || undefined,
        n: r.number,
        state: r.state,
        pdf: !(r.mimeType ?? "").startsWith("image/")
          ? r.fileKey || r.url
          : null,
        img:
          r.previewKey ||
          r.previewUrl ||
          ((r.mimeType ?? "").startsWith("image/") ? r.fileKey || r.url : null),
      })),
  }));
  const reads = await tx
    .select()
    .from(modelReads)
    .where(eq(modelReads.projectId, projectId));
  const recs: ReadRec[] = reads.map(r => ({
    ...readData.parse(r.data),
    key: MD.idOf(r.sheetId, r.rev, r.page),
    id: r.id,
    sid: r.sheetId,
    rev: r.rev,
    pg: r.page,
    v: r.readerVersion,
    version: r.version,
    by: r.readBy,
    at: "",
  }));
  const requestedGuids = keys
    .map(k => guidOfImportKey(k))
    .filter((guid): guid is string => guid !== null);
  const imported = requestedGuids.length
    ? await loadImportedPieces(tx, projectId, requestedGuids)
    : [];
  const catalog = new Map(
    buildWorkspaceCatalog(lite, recs, MD.cleanSettings(data), imported).map(
      p => [p.key, p]
    )
  );
  return { catalog, lite };
}

async function lockProject(tx: Tx, projectId: number) {
  const [p] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
    .for("update");
  if (!p) notFound("Job");
}

async function lockSheetRev(
  tx: Tx,
  sheetId: number,
  projectId: number,
  rev: number
) {
  const [x] = await tx
    .select()
    .from(drawingSheets)
    .where(eq(drawingSheets.id, sheetId))
    .limit(1)
    .for("update");
  if (!x || x.projectId !== projectId) notFound("Sheet on this job");
  const [r] = await tx
    .select()
    .from(drawingRevisions)
    .where(
      and(
        eq(drawingRevisions.sheetId, sheetId),
        eq(drawingRevisions.number, rev)
      )
    )
    .limit(1)
    .for("update");
  if (!r) bad(`${x.sheetNumber} has no Rev ${rev}`);
  return x;
}

export const modelRouter = router({
  /** Every read on the job (pieces included) and the job's settings. */
  job: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      await d.transaction(async tx => {
        await lockProject(tx, input.projectId);
        await migrateModelHistory(tx, input.projectId);
      });
      const [reads, [job], canEdit] = await Promise.all([
        d
          .select()
          .from(modelReads)
          .where(eq(modelReads.projectId, input.projectId)),
        d
          .select()
          .from(modelJobs)
          .where(eq(modelJobs.projectId, input.projectId))
          .limit(1),
        hasPriv(ctx, "project.edit", input.projectId),
      ]);
      return {
        canEdit,
        reads: reads.map(r => ({ ...r, data: readData.parse(r.data) })),
        settings: {
          data: jobData.parse(job?.data ?? {}),
          version: job?.version ?? 0,
        },
      };
    }),

  workspacePieces: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        afterId: z.number().int().min(0).default(0),
        expectedVersion: z.number().int().min(0),
      })
    )
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      return d.transaction(async tx => {
        await lockProject(tx, input.projectId);
        const job = await migrateModelHistory(tx, input.projectId);
        if ((job?.version ?? 0) !== input.expectedVersion) settingsConflict();
        const rows = await tx
          .select()
          .from(modelWorkspacePieces)
          .where(
            and(
              eq(modelWorkspacePieces.projectId, input.projectId),
              gt(modelWorkspacePieces.id, input.afterId)
            )
          )
          .orderBy(asc(modelWorkspacePieces.id))
          .limit(201);
        return {
          pieces: rows.slice(0, 200).map(r => ({
            id: r.id,
            key: r.pieceKey,
            record: workspaceSchema.parse({ [r.pieceKey]: r.state })[
              r.pieceKey
            ],
          })),
          nextCursor: rows.length > 200 ? rows[199].id : null,
        };
      });
    }),
  workspaceHistory: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        pieceKey: z.string().max(240).optional(),
        afterId: z.number().int().min(0).default(0),
        throughId: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(100).default(100),
      })
    )
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      return d.transaction(async tx => {
        await lockProject(tx, input.projectId);
        await migrateModelHistory(tx, input.projectId);
        const [last] = await tx
          .select({ id: modelWorkspaceEvents.id })
          .from(modelWorkspaceEvents)
          .where(eq(modelWorkspaceEvents.projectId, input.projectId))
          .orderBy(desc(modelWorkspaceEvents.id))
          .limit(1);
        const throughId = input.throughId ?? last?.id ?? 0;
        return {
          ...(await historyPage(
            tx,
            input.projectId,
            input.afterId,
            input.limit,
            input.pieceKey,
            throughId
          )),
          throughId,
        };
      });
    }),

  /** Save only the expected read identity/version; { id: null, version: 0 } creates without overwriting. */
  saveRead: protectedProcedure
    .input(
      z.object({
        sheetId: zId,
        rev: z.number().int().min(0).max(999),
        page: z.number().int().min(1).max(500).default(1),
        readerVersion: z.number().int().min(0).max(10000).default(0),
        data: readData,
        expected: z.object({
          id: zId.nullable(),
          version: z.number().int().min(0),
        }),
        /** what changed, for the sheet's history ("read framing: 42 pieces", "accepted 12 pieces") */
        summary: z.string().max(300).optional(),
        /** a fresh read replaces the page's pieces; otherwise it must be the same read being reviewed */
        fresh: z.boolean().default(false),
        /**
         * An unattended refresh by a newer reader (the Auto builder). Saved only while the model's settings (which hold
         * the verification/erection records) are still at settingsVersion and the stored read is still all reader
         * output — otherwise a conflict, so a person's review or tracking made meanwhile is never replaced.
         */
        autoRefresh: z
          .object({ settingsVersion: z.number().int().min(0) })
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [x] = await d
        .select()
        .from(drawingSheets)
        .where(eq(drawingSheets.id, input.sheetId))
        .limit(1);
      if (!x) notFound("Sheet");
      await requireJobModule(ctx, x.projectId, "project.edit");
      const ids = new Set<string>();
      for (const p of input.data.pcs) {
        if (ids.has(p.id)) bad(`Piece ${p.id} is listed twice`);
        ids.add(p.id);
      }
      const now = new Date();
      const result = await d.transaction(async tx => {
        await lockProject(tx, x.projectId);
        await lockSheetRev(tx, input.sheetId, x.projectId, input.rev);
        if (input.autoRefresh) {
          if (!input.fresh) bad("An automatic refresh must be a fresh read");
          const [job] = await tx
            .select({ version: modelJobs.version })
            .from(modelJobs)
            .where(eq(modelJobs.projectId, x.projectId))
            .limit(1)
            .for("update");
          if ((job?.version ?? 0) !== input.autoRefresh.settingsVersion)
            readConflict();
          if (input.expected.id !== null) {
            const [cur] = await tx
              .select({ data: modelReads.data })
              .from(modelReads)
              .where(
                and(
                  eq(modelReads.id, input.expected.id),
                  eq(modelReads.projectId, x.projectId)
                )
              )
              .limit(1)
              .for("update");
            const pcs = (
              cur?.data as { pcs?: { st?: unknown }[] } | null | undefined
            )?.pcs;
            if (
              !cur ||
              (Array.isArray(pcs) && pcs.some(p => !p || p.st !== "auto"))
            )
              readConflict();
          }
        }
        if (input.expected.id !== null) {
          const version = input.expected.version + 1;
          const [updated] = await tx
            .update(modelReads)
            .set({
              data: input.data,
              version,
              updatedBy: ctx.user.id,
              ...(input.fresh
                ? {
                    readerVersion: input.readerVersion,
                    readBy: ctx.user.id,
                    readAt: now,
                  }
                : {}),
            })
            .where(
              and(
                eq(modelReads.id, input.expected.id),
                eq(modelReads.version, input.expected.version),
                eq(modelReads.projectId, x.projectId),
                eq(modelReads.sheetId, input.sheetId),
                eq(modelReads.rev, input.rev),
                eq(modelReads.page, input.page)
              )
            );
          if (updated.affectedRows !== 1) readConflict();
          return { id: input.expected.id, version };
        }
        if (input.expected.version !== 0) readConflict();
        try {
          const [{ id }] = await tx
            .insert(modelReads)
            .values({
              projectId: x.projectId,
              sheetId: x.id,
              rev: input.rev,
              page: input.page,
              readerVersion: input.readerVersion,
              data: input.data,
              version: 1,
              readBy: ctx.user.id,
              readAt: now,
              updatedBy: ctx.user.id,
            })
            .$returningId();
          return { id, version: 1 };
        } catch (e) {
          if (isDup(e)) readConflict();
          throw e;
        }
      });
      await logActivity(ctx, {
        projectId: x.projectId,
        entityType: "drawingSheet",
        entityId: x.id,
        action: "framing",
        summary: `${input.summary || (input.fresh ? `read framing of ${x.sheetNumber}` : `reviewed framing of ${x.sheetNumber}`)} · Rev ${input.rev}${input.page > 1 ? ` p${input.page}` : ""}`,
      });
      return result;
    }),

  removeRead: protectedProcedure
    .input(z.object({ id: zId, version: z.number().int().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [r] = await d
        .select()
        .from(modelReads)
        .where(eq(modelReads.id, input.id))
        .limit(1);
      if (!r) readConflict();
      await requireJobModule(ctx, r.projectId, "project.edit");
      await d.transaction(async tx => {
        await lockProject(tx, r.projectId);
        const [removed] = await tx
          .delete(modelReads)
          .where(
            and(
              eq(modelReads.id, input.id),
              eq(modelReads.version, input.version),
              eq(modelReads.projectId, r.projectId)
            )
          );
        if (removed.affectedRows !== 1) readConflict();
      });
      await logActivity(ctx, {
        projectId: r.projectId,
        entityType: "drawingSheet",
        entityId: r.sheetId,
        action: "framing",
        summary: `cleared the framing read of Rev ${r.rev}`,
      });
      return { ok: true };
    }),

  workspaceEvent: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        requestId: z.string().uuid(),
        expectedVersion: z.number().int().min(0),
        pieces: z
          .array(
            z.object({
              key: z.string().max(240),
              fingerprint: z.string().max(100),
            })
          )
          .min(1)
          .max(500),
        action: workspaceActionSchema,
        /** Bulk field milestones: further stage actions applied in the same transaction after `action`. */
        moreStages: z.array(workspaceActionSchema).max(4).optional(),
        /** Bulk milestone mode (opt-in): tolerate an outdated job version, skip changed pieces and unchanged milestones. */
        bulk: z.boolean().optional(),
        /**
         * Bulk only: for pieces whose stored record is out of date (drawing re-issued/re-attached) but whose
         * current fingerprint the user is looking at, start a new cycle and carry the prior milestones forward.
         * Explicit user confirmation; recorded as events with an explanatory note.
         */
        carryForward: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      const actions = [input.action, ...(input.moreStages ?? [])];
      // Milestone-only saves append per-piece events; each piece is re-validated by fingerprint below,
      // so they do not need the whole job's settings version to be unchanged (no lost bulk saves).
      const stageOnly = actions.every(a => a.kind === "stage");
      const lenient = stageOnly && input.bulk === true;
      if (input.moreStages?.length && !lenient)
        bad("Only field milestones can be combined in one bulk save");
      if (
        stageOnly &&
        new Set(actions.map(a => (a as { stage: string }).stage)).size !==
          actions.length
      )
        bad("Each milestone can appear once per save");
      if (!stageOnly && input.pieces.length > 200)
        bad("Checks and corrections apply to one piece at a time");
      const d = await db();
      return d.transaction(async tx => {
        await lockProject(tx, input.projectId);
        const payloadHash = createHash("sha256")
          .update(JSON.stringify({ input, userId: ctx.user.id }))
          .digest("hex");
        const [receipt] = await tx
          .select()
          .from(modelWorkspaceReceipts)
          .where(
            and(
              eq(modelWorkspaceReceipts.projectId, input.projectId),
              eq(modelWorkspaceReceipts.requestId, input.requestId)
            )
          )
          .limit(1);
        if (receipt) {
          if (receipt.payloadHash !== payloadHash)
            bad("Request ID was already used with different inputs");
          return { version: receipt.version } as {
            version: number;
            applied?: number;
            unchanged?: number;
            skipped?: string[];
            replayed?: boolean;
          };
        }
        const job = await migrateModelHistory(tx, input.projectId);
        if (!lenient && (job?.version ?? 0) !== input.expectedVersion)
          settingsConflict();
        const data = jobData.parse(job?.data ?? {});
        data.workspace = await loadWorkspace(
          tx,
          input.projectId,
          input.pieces.map(p => p.key)
        );
        const { catalog, lite } = await jobCatalog(
          tx,
          input.projectId,
          data,
          input.pieces.map(p => p.key)
        );
        if (new Set(input.pieces.map(p => p.key)).size !== input.pieces.length)
          bad("Duplicate selected pieces");
        if (
          input.action.kind !== "stage" &&
          input.action.kind !== "rebase" &&
          input.pieces.some(p => p.key.startsWith("ifc:"))
        )
          bad(
            "IFC pieces support erection stages, not drawing checks, evidence links or geometry corrections. Edit the source IFC model instead."
          );
        if (input.action.kind !== "stage" && input.pieces.length !== 1)
          bad("Checks and corrections apply to one piece at a time");
        if (actions.some(a => a.documents.length)) {
          const docs = await tx
            .select()
            .from(documents)
            .where(
              and(
                eq(documents.projectId, input.projectId),
                eq(documents.isDeleted, false),
                inArray(documents.id, [
                  ...new Set(actions.flatMap(a => a.documents)),
                ])
              )
            );
          if (
            new Set(docs.map(d => d.id)).size !==
            new Set(actions.flatMap(a => a.documents)).size
          )
            bad("Attachment is not an active document on this job");
        }
        if (input.action.kind === "review" || input.action.kind === "link") {
          const e = input.action.evidence,
            s = lite.find(s => s.id === e.sheetId);
          if (!s || !s.revs.some(r => r.n === e.rev && r.pdf))
            bad("Select a PDF revision belonging to this job");
          if (!evidenceIsCurrent(e, lite))
            bad(
              "The evidence attachment or revision changed; reopen its current PDF before saving"
            );
        }
        let workspace = data.workspace ?? {};
        let applied = 0,
          unchanged = 0;
        const skipped: string[] = [];
        const changedKeys = new Set<string>();
        for (const request of input.pieces) {
          const piece = catalog.get(request.key);
          const outOfDate =
            !!piece &&
            piece.fingerprint === request.fingerprint &&
            !piece.imported &&
            !!workspace[request.key] &&
            !recordCurrent(workspace[request.key], piece.fingerprint);
          if (lenient && outOfDate && input.carryForward) {
            const prior = Object.entries(workspace[request.key].stages)
              .filter(([, v]) => v)
              .map(([k]) => k);
            const who = {
              id: ctx.user.id,
              name: (ctx.user.name || "User " + ctx.user.id).slice(0, 200),
            };
            const at = new Date().toISOString();
            const fallback = (actions[0] as { date: string }).date;
            const originals =
              (
                await originalStageDates(tx, input.projectId, [request.key])
              ).get(request.key) ?? {};
            try {
              workspace = appendWorkspaceEvent(
                workspace,
                piece!,
                {
                  kind: "rebase",
                  note: "Carried forward in bulk: piece source (drawing or stair layout) changed; user confirmed the piece is unchanged and kept its milestones.",
                  documents: [],
                },
                who,
                at
              );
              for (const stage of prior)
                workspace = appendWorkspaceEvent(
                  workspace,
                  piece!,
                  carriedStage(
                    stage as Stage,
                    originals[stage as Stage],
                    fallback
                  ),
                  who,
                  at
                );
            } catch (e) {
              bad(e instanceof Error ? e.message : "Invalid workspace event");
            }
            applied += prior.length;
            changedKeys.add(request.key);
          }
          if (
            lenient &&
            (!piece ||
              piece.fingerprint !== request.fingerprint ||
              (workspace[request.key] &&
                !recordCurrent(workspace[request.key], piece.fingerprint) &&
                !piece.imported))
          ) {
            // Bulk milestones: report pieces whose geometry/drawing changed instead of failing the whole batch.
            skipped.push(request.key);
            continue;
          }
          if (!piece || piece.fingerprint !== request.fingerprint)
            throw new TRPCError({
              code: "CONFLICT",
              message:
                "Piece geometry or drawing changed; reload before saving.",
            });
          if (input.action.kind === "review" && piece.sourceStale)
            bad(
              "Rebuild or update this model from current drawings before checking it"
            );
          if (input.action.kind === "correction" && !piece.geometry)
            bad(
              "Place this piece in the source model before correcting its 3D geometry"
            );
          for (const action of actions) {
            if (
              lenient &&
              action.kind === "stage" &&
              workspace[piece.key] &&
              recordCurrent(workspace[piece.key], piece.fingerprint) &&
              !!workspace[piece.key].stages[action.stage] === action.done
            ) {
              unchanged++;
              continue; // already at this milestone state: no duplicate history event
            }
            try {
              workspace = appendWorkspaceEvent(
                // GlobalId is the erection identity across detailer re-issues. Preserve stages/history
                // while moving its current fingerprint to the newest import (events retain their own).
                piece.imported &&
                  workspace[piece.key] &&
                  workspace[piece.key].fingerprint !== piece.fingerprint &&
                  action.kind === "stage"
                  ? {
                      ...workspace,
                      [piece.key]: {
                        ...workspace[piece.key],
                        name: piece.name,
                        fingerprint: piece.fingerprint,
                      },
                    }
                  : workspace,
                piece,
                action,
                {
                  id: ctx.user.id,
                  name: (ctx.user.name || "User " + ctx.user.id).slice(0, 200),
                },
                new Date().toISOString()
              );
            } catch (e) {
              bad(e instanceof Error ? e.message : "Invalid workspace event");
            }
            applied++;
            changedKeys.add(piece.key);
          }
        }
        if (!changedKeys.size) {
          // Nothing to record (all already set or skipped): no version bump; still idempotent via receipt.
          const version = job?.version ?? 0;
          await tx.insert(modelWorkspaceReceipts).values({
            projectId: input.projectId,
            requestId: input.requestId,
            payloadHash,
            version,
          });
          return { version, applied, unchanged, skipped, replayed: false };
        }
        for (const key of changedKeys)
          await saveWorkspaceRecord(tx, input.projectId, key, workspace[key]);
        const { workspace: _state, ...next } = data;
        if (job)
          await tx
            .update(modelJobs)
            .set({
              data: next,
              version: job.version + 1,
              updatedBy: ctx.user.id,
            })
            .where(eq(modelJobs.projectId, input.projectId));
        else
          await tx.insert(modelJobs).values({
            projectId: input.projectId,
            data: next,
            version: 1,
            updatedBy: ctx.user.id,
          });
        const version = (job?.version ?? 0) + 1;
        await tx.insert(modelWorkspaceReceipts).values({
          projectId: input.projectId,
          requestId: input.requestId,
          payloadHash,
          version,
        });
        return { version, applied, unchanged, skipped, replayed: false };
      });
    }),

  saveSettings: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        data: jobData,
        expectedVersion: z.number().int().min(0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      const d = await db();
      return d.transaction(async tx => {
        await lockProject(tx, input.projectId);
        // Row lock only: the result is not read here.
        await tx
          .select()
          .from(modelJobs)
          .where(eq(modelJobs.projectId, input.projectId))
          .limit(1)
          .for("update");
        await migrateModelHistory(tx, input.projectId);
        const { workspace: _ignored, ...data } = input.data;
        // model_jobs has no generated row ID: projectId is its stable primary-key identity.
        if (input.expectedVersion > 0) {
          const [updated] = await tx
            .update(modelJobs)
            .set({
              data,
              version: input.expectedVersion + 1,
              updatedBy: ctx.user.id,
            })
            .where(
              and(
                eq(modelJobs.projectId, input.projectId),
                eq(modelJobs.version, input.expectedVersion)
              )
            );
          if (updated.affectedRows !== 1) settingsConflict();
        } else {
          try {
            await tx.insert(modelJobs).values({
              projectId: input.projectId,
              data,
              version: 1,
              updatedBy: ctx.user.id,
            });
          } catch (e) {
            if (isDup(e)) settingsConflict();
            throw e;
          }
        }
        return { version: input.expectedVersion + 1 };
      });
    }),
});
