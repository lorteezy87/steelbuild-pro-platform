/**
 * Drawing register: sets, sheets, revisions (draft → signed off → issued → superseded), holds and set issues.
 * Rules are in shared/drawings.ts and are enforced here against the database as it is now — the client only uses
 * them to show the actions that will succeed.
 *
 * Privileges: viewing needs project.view; sheets, revisions and holds need document.upload; drawing sets and
 * recording set issues need project.edit (editors), as does renumbering or deleting a sheet a set issue sent.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { MARK_KINDS, MARK_STATUSES, zMarkStyle } from "@shared/marks";
import { drawingMarks, drawingScales } from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { hasPriv, requireJobModule } from "../../security/guard";
import {
  applyMarkChanges,
  markSummary,
  type MarkChange,
} from "../../services/drawingMarks";
import { bad, notFound, zId, zText } from "../_util";
import { sheetOr404, lockProject, lockSheet, log, type Ctx } from "./shared";

const zMarkPoints = z
  .array(
    z.tuple([z.number().min(-0.05).max(1.05), z.number().min(-0.05).max(1.05)])
  )
  .min(1)
  .max(4000);
const zMarkColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const zMarkNote = zText(500).nullable().optional();

/** Checks access, locks the job and sheet, applies the markup changes together and records one activity. */
async function changeMarks(ctx: Ctx, sheetId: number, change: MarkChange) {
  const x = await sheetOr404(sheetId);
  await requireJobModule(ctx, x.projectId, "document.upload");
  const mayEditOthers = await hasPriv(ctx, "project.edit", x.projectId);
  const d = await db();
  const result = await d.transaction(async tx => {
    await lockProject(tx, x.projectId);
    const { x: sheet, revs } = await lockSheet(tx, x.id, x.projectId);
    return applyMarkChanges(
      tx,
      { sheet, revs, userId: ctx.user.id, mayEditOthers },
      change
    );
  });
  const summary = markSummary(result, x.sheetNumber);
  if (summary) await log(ctx, x, "drawingSheet", "markup", summary);
  return result;
}

/** markup: spread into drawingsRouter; procedure names are part of the API. */
export const markupProcedures = {
  /* -------------------------- Markups --------------------------- */

  marks: protectedProcedure
    .input(z.object({ sheetId: zId }))
    .query(async ({ ctx, input }) => {
      const x = await sheetOr404(input.sheetId);
      await requireJobModule(ctx, x.projectId);
      const d = await db();
      const [marks, scales] = await Promise.all([
        d
          .select()
          .from(drawingMarks)
          .where(
            and(eq(drawingMarks.sheetId, x.id), isNull(drawingMarks.deletedAt))
          )
          .orderBy(asc(drawingMarks.id)),
        d.select().from(drawingScales).where(eq(drawingScales.sheetId, x.id)),
      ]);
      return {
        marks,
        scales,
        canMark: await hasPriv(ctx, "document.upload", x.projectId),
        canEdit: await hasPriv(ctx, "project.edit", x.projectId),
        me: ctx.user.id,
      };
    }),

  /**
   * Add, change, remove and bring back markups on one sheet, all or nothing. Anyone who uploads drawings adds markups
   * and sets their review status; only a markup's author or an editor changes or removes it.
   */
  applyMarks: protectedProcedure
    .input(
      z.object({
        sheetId: zId,
        add: z
          .array(
            z.object({
              rev: z.number().int().min(0).max(999),
              page: z.number().int().min(1).max(500),
              kind: z.enum(MARK_KINDS),
              points: zMarkPoints,
              color: zMarkColor,
              note: zMarkNote,
              style: zMarkStyle.nullable().optional(),
            })
          )
          .max(200)
          .default([]),
        update: z
          .array(
            z.object({
              id: zId,
              points: zMarkPoints.optional(),
              color: zMarkColor.optional(),
              note: zMarkNote,
              style: zMarkStyle.nullable().optional(),
              status: z.enum(MARK_STATUSES).optional(),
            })
          )
          .max(500)
          .default([]),
        remove: z.array(zId).max(500).default([]),
        restore: z.array(zId).max(500).default([]),
      })
    )
    .mutation(({ ctx, input: { sheetId, ...change } }) =>
      changeMarks(ctx, sheetId, change)
    ),

  /** Add or change one markup. */
  saveMark: protectedProcedure
    .input(
      z.object({
        id: zId.optional(),
        sheetId: zId,
        rev: z.number().int().min(0).max(999),
        page: z.number().int().min(1).max(500).default(1),
        kind: z.enum(MARK_KINDS),
        points: zMarkPoints,
        color: zMarkColor.default("#E8590C"),
        note: zMarkNote,
      })
    )
    .mutation(async ({ ctx, input: { id, sheetId, ...m } }) => {
      const res = await changeMarks(
        ctx,
        sheetId,
        id
          ? {
              update: [
                {
                  id,
                  points: m.points,
                  color: m.color,
                  note: m.note ?? null,
                },
              ],
            }
          : { add: [m] }
      );
      const at = id ? res.updated[0] : res.added[0];
      return { id: at.id, label: at.label };
    }),

  removeMark: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [m] = await d
        .select()
        .from(drawingMarks)
        .where(eq(drawingMarks.id, input.id))
        .limit(1);
      if (!m || m.deletedAt) notFound("Markup");
      await changeMarks(ctx, m.sheetId, { remove: [m.id] });
      return { ok: true, mark: m };
    }),

  /** Set (or clear, with null) a page's scale: feet across the full page width. */
  setScale: protectedProcedure
    .input(
      z.object({
        sheetId: zId,
        rev: z.number().int().min(0).max(999),
        page: z.number().int().min(1).max(500).default(1),
        feetPerWidth: z.number().positive().max(100000).nullable(),
        label: zText(60).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const x = await sheetOr404(input.sheetId);
      await requireJobModule(ctx, x.projectId, "document.upload");
      const d = await db();
      await d.transaction(async tx => {
        await lockProject(tx, x.projectId);
        const { x: current, revs } = await lockSheet(tx, x.id, x.projectId);
        if (!revs.some(r => r.number === input.rev))
          bad(`${current.sheetNumber} has no Rev ${input.rev}`);
        const where = and(
          eq(drawingScales.sheetId, current.id),
          eq(drawingScales.rev, input.rev),
          eq(drawingScales.page, input.page)
        );
        if (input.feetPerWidth == null)
          await tx.delete(drawingScales).where(where);
        else
          await tx
            .insert(drawingScales)
            .values({
              sheetId: current.id,
              rev: input.rev,
              page: input.page,
              feetPerWidth: input.feetPerWidth,
              label: input.label?.trim() || null,
              createdBy: ctx.user.id,
            })
            .onDuplicateKeyUpdate({
              set: {
                feetPerWidth: input.feetPerWidth,
                label: input.label?.trim() || null,
                createdBy: ctx.user.id,
              },
            });
      });
      await log(
        ctx,
        x,
        "drawingSheet",
        "scale",
        input.feetPerWidth == null
          ? `cleared the scale of ${x.sheetNumber} Rev ${input.rev}`
          : `set the scale of ${x.sheetNumber} Rev ${input.rev}${input.label ? ` to ${input.label}` : ""}`
      );
      return { ok: true };
    }),
};
