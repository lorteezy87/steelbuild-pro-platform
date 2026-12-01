/**
 * Drawing register: sets, sheets, revisions (draft → signed off → issued → superseded), holds and set issues.
 * Rules are in shared/drawings.ts and are enforced here against the database as it is now — the client only uses
 * them to show the actions that will succeed.
 *
 * Privileges: viewing needs project.view; sheets, revisions and holds need document.upload; drawing sets and
 * recording set issues need project.edit (editors), as does renumbering or deleting a sheet a set issue sent.
 */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { drawingMarks, drawingScales } from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { hasPriv, requireJobModule } from "../../security/guard";
import { bad, notFound, zId, zText } from "../_util";
import { MARK_KINDS, sheetOr404, lockProject, lockSheet, log } from "./shared";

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
          .where(eq(drawingMarks.sheetId, x.id))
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

  /** Add or change a markup. Anyone who uploads drawings adds markups; only its author or an editor changes one. */
  saveMark: protectedProcedure
    .input(
      z.object({
        id: zId.optional(),
        sheetId: zId,
        rev: z.number().int().min(0).max(999),
        page: z.number().int().min(1).max(500).default(1),
        kind: z.enum(MARK_KINDS),
        points: z
          .array(
            z.tuple([
              z.number().min(-0.05).max(1.05),
              z.number().min(-0.05).max(1.05),
            ])
          )
          .min(1)
          .max(4000),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .default("#E8590C"),
        note: zText(500).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const x = await sheetOr404(input.sheetId);
      await requireJobModule(ctx, x.projectId, "document.upload");
      const d = await db();
      const two = ["arrow", "length", "rect", "cloud", "highlight"].includes(
        input.kind
      );
      if (two && input.points.length < 2) bad("This markup needs two points");
      if (input.kind === "area" && input.points.length < 3)
        bad("An area needs at least three points");
      const pts = input.points.map(
        ([a, b]) =>
          [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5] as [
            number,
            number,
          ]
      );
      const values = {
        rev: input.rev,
        page: input.page,
        kind: input.kind,
        points: pts,
        color: input.color,
        note: input.note?.trim() || null,
      };
      const result = await d.transaction(async tx => {
        await lockProject(tx, x.projectId);
        const { x: current, revs } = await lockSheet(tx, x.id, x.projectId);
        if (!revs.some(r => r.number === input.rev))
          bad(`${current.sheetNumber} has no Rev ${input.rev}`);
        if (input.id) {
          const [m] = await tx
            .select()
            .from(drawingMarks)
            .where(eq(drawingMarks.id, input.id))
            .limit(1)
            .for("update");
          if (!m || m.sheetId !== current.id) notFound("Markup");
          if (
            m.createdBy !== ctx.user.id &&
            !(await hasPriv(ctx, "project.edit", current.projectId))
          )
            bad("Only its author or an editor can change this markup");
          await tx
            .update(drawingMarks)
            .set(values)
            .where(eq(drawingMarks.id, m.id));
          return {
            id: m.id,
            label: m.label,
            summary: `changed a ${m.kind} markup on ${current.sheetNumber} Rev ${m.rev}${m.label ? ` (${m.label})` : ""}`,
          };
        }
        const existing = await tx
          .select({ label: drawingMarks.label })
          .from(drawingMarks)
          .where(eq(drawingMarks.sheetId, current.id))
          .for("update");
        if (existing.length >= 2000)
          bad("This sheet has 2,000 markups — remove some before adding more");
        const numbered =
          input.kind === "note" ||
          input.kind === "text" ||
          input.kind === "cloud";
        const label = numbered
          ? "N" +
            (Math.max(
              0,
              ...existing.map(e =>
                /^N(\d+)$/.test(e.label ?? "") ? Number(e.label!.slice(1)) : 0
              )
            ) +
              1)
          : null;
        const [{ id }] = await tx
          .insert(drawingMarks)
          .values({
            ...values,
            projectId: current.projectId,
            sheetId: current.id,
            label,
            createdBy: ctx.user.id,
          })
          .$returningId();
        return {
          id,
          label,
          summary: `added a ${input.kind} markup${label ? ` ${label}` : ""} on ${current.sheetNumber} Rev ${input.rev}${values.note ? `: ${values.note.slice(0, 120)}` : ""}`,
        };
      });
      await log(ctx, x, "drawingSheet", "markup", result.summary);
      return { id: result.id, label: result.label };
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
      if (!m) notFound("Markup");
      const x = await sheetOr404(m.sheetId);
      await requireJobModule(ctx, x.projectId, "document.upload");
      if (
        m.createdBy !== ctx.user.id &&
        !(await hasPriv(ctx, "project.edit", x.projectId))
      )
        bad("Only its author or an editor can remove this markup");
      await d.delete(drawingMarks).where(eq(drawingMarks.id, m.id));
      await log(
        ctx,
        x,
        "drawingSheet",
        "markup",
        `removed a ${m.kind} markup${m.label ? ` ${m.label}` : ""} from ${x.sheetNumber} Rev ${m.rev}`
      );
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
