/**
 * Drawing register: sets, sheets, revisions (draft → signed off → issued → superseded), holds and set issues.
 * Rules are in shared/drawings.ts and are enforced here against the database as it is now — the client only uses
 * them to show the actions that will succeed.
 *
 * Privileges: viewing needs project.view; sheets, revisions and holds need document.upload; drawing sets and
 * recording set issues need project.edit (editors), as does renumbering or deleting a sheet a set issue sent.
 */
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  applyAction,
  sheetEditProblem,
  type BulkSheetSkip,
} from "@shared/drawings";
import { drawingSheets, type DrawingSheet } from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { hasPriv, requireJobModule } from "../../security/guard";
import { orgToday } from "../../services/calendars";
import { zId, zText } from "../_util";
import {
  revLike,
  issuedInSet,
  validateSequence,
  validateSet,
  log,
  actionOnSheet,
  deleteSheetRecords,
  lockBatch,
  zBatchIds,
  zBulkPatch,
  zSheetAction,
  revStep,
  sheetActionPrivilege,
} from "./shared";

/** bulk: spread into drawingsRouter; procedure names are part of the API. */
export const bulkProcedures = {
  /** Record GC/EOR review outcomes or holds, skipping ineligible and stale sheets with their exact reason. */
  bulkAction: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        action: zSheetAction,
        items: z
          .array(z.object({ sheetId: zId, expectedRevisionId: zId.optional() }))
          .min(1)
          .max(500)
          .refine(
            items => new Set(items.map(i => i.sheetId)).size === items.length,
            "Select each sheet only once"
          ),
        holdReason: zText(500).nullable().optional(),
        holdRfiId: zId.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(
        ctx,
        input.projectId,
        sheetActionPrivilege(input.action)
      );
      const today = await orgToday();
      const d = await db();
      const result = await d.transaction(async tx => {
        const rows = await lockBatch(
          tx,
          input.projectId,
          input.items.map(i => i.sheetId)
        );
        const observed = new Map(
          input.items.map(i => [i.sheetId, i.expectedRevisionId])
        );
        const changed: Awaited<ReturnType<typeof actionOnSheet>>[] = [];
        const skipped: BulkSheetSkip[] = [];
        for (const { x, revs } of rows) {
          // Availability comes first in bulk so mixed selections receive applyAction's useful status reason.
          const available = applyAction(x, revLike(revs), input.action, today);
          if (!available.ok) {
            skipped.push({
              sheetId: x.id,
              sheet: x.sheetNumber,
              why: available.error,
            });
            continue;
          }
          try {
            changed.push(
              await actionOnSheet(
                tx,
                x,
                revs,
                { ...input, expectedRevisionId: observed.get(x.id) },
                today
              )
            );
          } catch (e) {
            // These are rule checks before the write. Database/event errors must never be disguised as skips.
            if (
              !(e instanceof TRPCError) ||
              !["BAD_REQUEST", "CONFLICT"].includes(e.code)
            )
              throw e;
            skipped.push({
              sheetId: x.id,
              sheet: x.sheetNumber,
              why: e.message,
            });
          }
        }
        return { changed, skipped };
      });
      for (const res of result.changed)
        await log(ctx, res.x, "drawingSheet", input.action, res.summary);
      return { done: result.changed.length, skipped: result.skipped };
    }),

  /** Only the provided detail fields change. Status remains controlled exclusively by actions. */
  bulkEdit: protectedProcedure
    .input(z.object({ projectId: zId, sheetIds: zBatchIds, patch: zBulkPatch }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "document.upload");
      const today = await orgToday();
      const d = await db();
      const result = await d.transaction(async tx => {
        const rows = await lockBatch(tx, input.projectId, input.sheetIds);
        await validateSet(tx, input.projectId, input.patch.setId);
        await validateSequence(tx, input.projectId, input.patch.sequenceTaskId);
        const patch = Object.fromEntries(
          Object.entries(input.patch).filter(([, v]) => v !== undefined)
        );
        const changed: DrawingSheet[] = [];
        const skipped: BulkSheetSkip[] = [];
        for (const { x } of rows) {
          const why = sheetEditProblem(x, input.patch, today);
          if (why) {
            skipped.push({ sheetId: x.id, sheet: x.sheetNumber, why });
            continue;
          }
          await tx
            .update(drawingSheets)
            .set(patch)
            .where(eq(drawingSheets.id, x.id));
          changed.push(x);
        }
        return { changed, skipped };
      });
      for (const x of result.changed)
        await log(
          ctx,
          x,
          "drawingSheet",
          "update",
          `edited sheet ${x.sheetNumber}`
        );
      return { done: result.changed.length, skipped: result.skipped };
    }),

  /** Same protected issue evidence and dependent-record cleanup as removeSheet. */
  bulkRemove: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        sheetIds: zBatchIds,
        confirm: z.literal("DELETE"),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "drawing.release");
      const canEdit = await hasPriv(ctx, "project.edit", input.projectId);
      const d = await db();
      const result = await d.transaction(async tx => {
        const rows = await lockBatch(tx, input.projectId, input.sheetIds);
        const changed: DrawingSheet[] = [];
        const skipped: BulkSheetSkip[] = [];
        for (const { x } of rows) {
          if ((await issuedInSet(tx, x)) && !canEdit) {
            skipped.push({
              sheetId: x.id,
              sheet: x.sheetNumber,
              why: `${x.sheetNumber} has been sent on a set issue, so only an editor can delete it`,
            });
            continue;
          }
          await deleteSheetRecords(tx, x);
          changed.push(x);
        }
        return { changed, skipped };
      });
      for (const x of result.changed)
        await log(
          ctx,
          x,
          "drawingSheet",
          "delete",
          `deleted sheet ${x.sheetNumber}`
        );
      return { done: result.changed.length, skipped: result.skipped };
    }),

  /** Sign off or issue only the revisions the caller observed. Each item is checked under its owning locks. */
  bulk: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        items: z
          .array(z.object({ sheetId: zId, revisionId: zId }))
          .min(1)
          .max(5000),
        step: z.enum(["signoff", "issue"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "drawing.release");
      let done = 0;
      const skipped: string[] = [];
      for (const item of input.items) {
        try {
          await revStep(ctx, item.revisionId, input.step, {
            projectId: input.projectId,
            sheetId: item.sheetId,
          });
          done++;
        } catch (e) {
          skipped.push(
            `Sheet ${item.sheetId}, revision ${item.revisionId}: ${e instanceof Error ? e.message : "failed"}`
          );
        }
      }
      return { done, skipped };
    }),
};
