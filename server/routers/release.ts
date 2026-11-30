import { TRPCError } from "@trpc/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  openGates,
  readGates,
  recordProblems,
  releaseLabel,
  releaseResult,
  zReleaseInput,
  type ReleaseRecord,
} from "@shared/release";
import { sequenceReleases, tasks } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { orgToday } from "../services/calendars";
import { bad, notFound, zId } from "./_util";

/**
 * Release readiness: the go/no-go checklist for a sequence before a crew starts on it.
 * Seeing it needs access to the job; changing or releasing it needs the right to edit the job's tasks.
 *
 * Two rules the workbook version could only flag are enforced here: a sequence cannot be released
 * while a gate is open, and the name and date on a release come from the signed-in person and the
 * company's current day, never from what was typed.
 */
type Row = typeof sequenceReleases.$inferSelect;

const asRecord = (row: Row): ReleaseRecord => ({
  gates: readGates(row.gates),
  reviewDate: row.reviewDate,
  blockerOwner: row.blockerOwner,
  nextAction: row.nextAction,
  actionDue: row.actionDue,
  released: row.released,
  releasedBy: row.releasedBy,
  releaseDate: row.releaseDate,
  reference: row.reference,
});

async function sequenceOr404(projectId: number, sequenceTaskId: number) {
  const d = await db();
  const [sequence] = await d
    .select({ id: tasks.id, name: tasks.name })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, sequenceTaskId),
        eq(tasks.projectId, projectId),
        eq(tasks.kind, "sequence")
      )
    )
    .limit(1);
  if (!sequence) notFound("Sequence");
  return sequence!;
}

async function rowOr404(id: number) {
  const d = await db();
  const [row] = await d
    .select()
    .from(sequenceReleases)
    .where(eq(sequenceReleases.id, id))
    .limit(1);
  if (!row) notFound("Readiness record");
  return row!;
}

export const releaseRouter = router({
  /** Every sequence on the job with its checklist, if it has one, plus the result and record check. */
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      const today = await orgToday();
      const sequences = await d
        .select({
          id: tasks.id,
          name: tasks.name,
          wbs: tasks.wbs,
          status: tasks.status,
        })
        .from(tasks)
        .where(
          and(eq(tasks.projectId, input.projectId), eq(tasks.kind, "sequence"))
        )
        .orderBy(asc(tasks.sortOrder), asc(tasks.id));
      const rows = await d
        .select()
        .from(sequenceReleases)
        .where(eq(sequenceReleases.projectId, input.projectId));
      const bySequence = new Map(rows.map(row => [row.sequenceTaskId, row]));
      const known = new Set(sequences.map(s => s.id));
      const view = (row: Row, sequenceExists: boolean) => {
        const record = asRecord(row);
        return {
          id: row.id,
          label: releaseLabel(row.id),
          ...record,
          openGates: openGates(record.gates).length,
          result: releaseResult(record),
          problems: recordProblems(record, today, sequenceExists),
          updatedAt: row.updatedAt,
        };
      };
      return {
        today,
        sequences: sequences.map(sequence => {
          const row = bySequence.get(sequence.id);
          return { sequence, record: row ? view(row, true) : null };
        }),
        // Checklists whose task is no longer a sequence: shown so they can be removed. (A deleted sequence takes its checklist with it.)
        orphans: rows
          .filter(row => !known.has(row.sequenceTaskId))
          .map(row => view(row, false)),
      };
    }),

  /** Create or change a sequence's checklist. Gates cannot be changed while it is released. */
  save: protectedProcedure
    .input(
      z.object({ projectId: zId, sequenceTaskId: zId, values: zReleaseInput })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      await sequenceOr404(input.projectId, input.sequenceTaskId);
      const d = await db();
      const [existing] = await d
        .select()
        .from(sequenceReleases)
        .where(eq(sequenceReleases.sequenceTaskId, input.sequenceTaskId))
        .limit(1);
      const values = input.values;
      if (existing) {
        if (existing.projectId !== input.projectId)
          notFound("Readiness record");
        if (
          existing.released &&
          JSON.stringify(readGates(existing.gates)) !==
            JSON.stringify(values.gates)
        )
          bad(
            "This sequence is released. Withdraw the release before changing a gate."
          );
        await d
          .update(sequenceReleases)
          .set(values)
          .where(eq(sequenceReleases.id, existing.id));
        return { id: existing.id };
      }
      try {
        const [result] = await d.insert(sequenceReleases).values({
          projectId: input.projectId,
          sequenceTaskId: input.sequenceTaskId,
          ...values,
          createdBy: ctx.user.id,
        });
        return { id: Number((result as { insertId: number }).insertId) };
      } catch (error) {
        // Two people opening the same sequence at once: the second save lands on the first one's record.
        if ((error as { code?: string }).code !== "ER_DUP_ENTRY") throw error;
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "Someone else just started this checklist. Reload to see it.",
        });
      }
    }),

  /** Sign off. Refused while any gate is open. The name and date are taken from the signed-in person and today. */
  release: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const row = await rowOr404(input.id);
      await requireJobModule(ctx, row.projectId, "task.edit");
      await sequenceOr404(row.projectId, row.sequenceTaskId);
      const open = openGates(readGates(row.gates)).length;
      if (open)
        bad(
          `${open} gate${open === 1 ? " is" : "s are"} still not ready. Close ${open === 1 ? "it" : "them"} or mark ${open === 1 ? "it" : "them"} Not required before releasing.`
        );
      if (row.released) return { ok: true };
      const d = await db();
      await d
        .update(sequenceReleases)
        .set({
          released: true,
          releasedBy: (ctx.user.name || ctx.user.email || "Unknown").slice(
            0,
            120
          ),
          releasedByUserId: ctx.user.id,
          releaseDate: await orgToday(),
        })
        .where(eq(sequenceReleases.id, row.id));
      return { ok: true };
    }),

  /** Take a release back, for example when a gate reopens. Clears who and when. */
  withdraw: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const row = await rowOr404(input.id);
      await requireJobModule(ctx, row.projectId, "task.edit");
      const d = await db();
      await d
        .update(sequenceReleases)
        .set({
          released: false,
          releasedBy: null,
          releasedByUserId: null,
          releaseDate: null,
        })
        .where(eq(sequenceReleases.id, row.id));
      return { ok: true };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const row = await rowOr404(input.id);
      await requireJobModule(ctx, row.projectId, "task.edit");
      const d = await db();
      await d.delete(sequenceReleases).where(eq(sequenceReleases.id, row.id));
      return { ok: true };
    }),
});
