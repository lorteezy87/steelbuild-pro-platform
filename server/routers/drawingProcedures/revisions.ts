/**
 * Drawing register: sets, sheets, revisions (draft → signed off → issued → superseded), holds and set issues.
 * Rules are in shared/drawings.ts and are enforced here against the database as it is now — the client only uses
 * them to show the actions that will succeed.
 *
 * Privileges: viewing needs project.view; sheets, revisions and holds need document.upload; drawing sets and
 * recording set issues need project.edit (editors), as does renumbering or deleting a sheet a set issue sent.
 */
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { nextRevNo, pendingRev } from "@shared/drawings";
import { drawingRevisions } from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { requireJobModule } from "../../security/guard";
import { orgToday } from "../../services/calendars";
import { bad, notFound, zId, zText } from "../_util";
import {
  zFile,
  zRevMeta,
  putFile,
  putPreview,
  putThumb,
  revMeta,
  sheetOr404,
  lockProject,
  lockSheet,
  log,
  revStep,
} from "./shared";

/** revisions: spread into drawingsRouter; procedure names are part of the API. */
export const revisionsProcedures = {
  /* ------------------------- Revisions -------------------------- */

  /** Start the next revision as a draft (only one revision may be pending at a time). */
  startRevision: protectedProcedure
    .input(
      z.object({
        sheetId: zId,
        /** The revision number the drawing states (import); the next number when not given. Must be newer than every revision. */
        number: z.number().int().min(0).max(999).optional(),
        notes: zText(500).nullable().optional(),
        file: zFile.optional(),
        ...zRevMeta,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const pre = await sheetOr404(input.sheetId);
      await requireJobModule(ctx, pre.projectId, "document.upload");
      const meta = revMeta(input, await orgToday());
      const f = input.file ? await putFile(pre.projectId, input.file) : null;
      const pv = await putPreview(pre.projectId, input.preview, input.thumb);
      const d = await db();
      const n = await d.transaction(async tx => {
        await lockProject(tx, pre.projectId);
        const { revs } = await lockSheet(tx, input.sheetId, pre.projectId);
        const p = pendingRev(revs);
        if (p)
          bad(
            `Rev ${p.number} is still ${p.state === "draft" ? "a draft" : "signed off and not issued"} — issue or discard it first`
          );
        const next = nextRevNo(revs);
        const n = input.number ?? next;
        if (n < next)
          bad(
            `Rev ${n} is not newer than ${pre.sheetNumber}'s latest revision (R${next - 1})`
          );
        await tx.insert(drawingRevisions).values({
          sheetId: input.sheetId,
          number: n,
          state: "draft",
          notes: input.notes?.trim() || null,
          createdBy: ctx.user.id,
          ...meta,
          ...(f ?? {}),
          ...(pv ?? {}),
        });
        return n;
      });
      await log(
        ctx,
        pre,
        "drawingSheet",
        "revision",
        `started Rev ${n} of ${pre.sheetNumber}${f || pv ? " with drawing" : ""}${meta.source ? ` · ${meta.source}` : ""}`
      );
      return { number: n };
    }),

  /**
   * Attach the drawing to a revision. A draft's drawing may be replaced; a signed-off or issued revision takes a
   * drawing only if it has none (replacing it would change what was signed off). Superseded revisions are closed.
   */
  attachFile: protectedProcedure
    .input(z.object({ revisionId: zId, file: zFile }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [r0] = await d
        .select()
        .from(drawingRevisions)
        .where(eq(drawingRevisions.id, input.revisionId))
        .limit(1);
      if (!r0) notFound("Revision");
      const pre = await sheetOr404(r0.sheetId);
      await requireJobModule(ctx, pre.projectId, "document.upload");
      const f = await putFile(pre.projectId, input.file);
      await d.transaction(async tx => {
        await lockProject(tx, pre.projectId);
        const { revs } = await lockSheet(tx, r0.sheetId, pre.projectId);
        const r = revs.find(v => v.id === r0.id);
        if (!r) notFound("Revision");
        if (r.state === "superseded")
          bad(
            `Rev ${r.number} is superseded — attach drawings to the current revision`
          );
        if (r.state !== "draft" && r.url)
          bad(
            `Rev ${r.number} is ${r.state === "checked" ? "signed off" : "issued"} with its drawing — start a new revision to change it`
          );
        await tx
          .update(drawingRevisions)
          .set(f)
          .where(eq(drawingRevisions.id, r.id));
      });
      await log(
        ctx,
        pre,
        "drawingSheet",
        "attach",
        `attached ${input.file.fileName} to ${pre.sheetNumber} Rev ${r0.number}`
      );
      return { ok: true };
    }),

  /**
   * Store a thumbnail for a revision that has none (sheets imported before thumbnails existed).
   * Made in the browser of someone who can upload drawings; an existing thumbnail is kept.
   */
  saveThumb: protectedProcedure
    .input(z.object({ revisionId: zId, thumb: zFile }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [r] = await d
        .select({
          sheetId: drawingRevisions.sheetId,
          thumbKey: drawingRevisions.thumbKey,
        })
        .from(drawingRevisions)
        .where(eq(drawingRevisions.id, input.revisionId))
        .limit(1);
      if (!r) notFound("Revision");
      const pre = await sheetOr404(r.sheetId);
      await requireJobModule(ctx, pre.projectId, "document.upload");
      if (r.thumbKey) return { saved: false };
      const key = await putThumb(pre.projectId, input.thumb);
      const [res] = await d
        .update(drawingRevisions)
        .set({ thumbKey: key })
        .where(
          and(
            eq(drawingRevisions.id, input.revisionId),
            isNull(drawingRevisions.thumbKey)
          )
        );
      return { saved: res.affectedRows === 1 };
    }),

  /** Sign off a draft revision (checked). */
  signOff: protectedProcedure
    .input(z.object({ revisionId: zId }))
    .mutation(async ({ ctx, input }) => {
      return revStep(ctx, input.revisionId, "signoff");
    }),

  /** Withdraw a sign-off: back to draft, if nobody issued it meanwhile. */
  undoSignOff: protectedProcedure
    .input(z.object({ revisionId: zId }))
    .mutation(async ({ ctx, input }) => {
      return revStep(ctx, input.revisionId, "undo");
    }),

  /** Discard a draft revision. Only while an issued revision stays current (a sheet always keeps a revision). */
  discardDraft: protectedProcedure
    .input(z.object({ revisionId: zId }))
    .mutation(async ({ ctx, input }) => {
      return revStep(ctx, input.revisionId, "discard");
    }),

  /** Issue a signed-off revision: it becomes current, the previous one is superseded, and the sheet goes to review. */
  issueRevision: protectedProcedure
    .input(z.object({ revisionId: zId }))
    .mutation(async ({ ctx, input }) => {
      return revStep(ctx, input.revisionId, "issue");
    }),
};
