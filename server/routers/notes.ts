import { and, desc, eq, isNull, like } from "drizzle-orm";
import { z } from "zod";
import { projects, userNotes } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { notFound, zId } from "./_util";

/**
 * A person's own running notes: general ones, and ones kept on a job.
 * Notes are private. Every query and change is limited to the signed-in author; a job note also needs access to that job.
 */
export const NOTE_MAX = 10_000;
const zBody = z
  .string()
  .trim()
  .min(1, "Write something first")
  .max(
    NOTE_MAX,
    `A note can hold ${NOTE_MAX.toLocaleString("en-US")} characters`
  );
type Ctx = Parameters<typeof requireJobModule>[0];

/** Escape LIKE wildcards so a search for "50%" or "a_b" matches those characters literally. */
export const likeTerm = (term: string) =>
  `%${term.replace(/[\\%_]/g, c => `\\${c}`)}%`;

async function ownNote(ctx: Ctx, id: number) {
  const d = await db();
  const [note] = await d
    .select()
    .from(userNotes)
    .where(and(eq(userNotes.id, id), eq(userNotes.userId, ctx.user!.id)))
    .limit(1);
  // Someone else's note answers exactly like a note that does not exist.
  if (!note) notFound("Note");
  return { d, note };
}

/** The author's notes, pinned first, then newest first. projectId: a job id, null for general notes, omitted for everything. */
export async function listNotes(
  ctx: Ctx,
  input: { projectId?: number | null; search?: string; limit?: number }
) {
  if (typeof input.projectId === "number")
    await requireJobModule(ctx, input.projectId);
  const d = await db();
  const search = input.search?.trim();
  const rows = await d
    .select({
      id: userNotes.id,
      projectId: userNotes.projectId,
      projectCode: projects.code,
      projectName: projects.name,
      body: userNotes.body,
      pinned: userNotes.pinned,
      createdAt: userNotes.createdAt,
      editedAt: userNotes.editedAt,
    })
    .from(userNotes)
    .leftJoin(projects, eq(projects.id, userNotes.projectId))
    .where(
      and(
        eq(userNotes.userId, ctx.user!.id),
        input.projectId === undefined
          ? undefined
          : input.projectId === null
            ? isNull(userNotes.projectId)
            : eq(userNotes.projectId, input.projectId),
        search ? like(userNotes.body, likeTerm(search)) : undefined
      )
    )
    .orderBy(
      desc(userNotes.pinned),
      desc(userNotes.createdAt),
      desc(userNotes.id)
    )
    .limit(Math.min(Math.max(input.limit ?? 200, 1), 500) + 1);
  const limit = Math.min(Math.max(input.limit ?? 200, 1), 500);
  return { notes: rows.slice(0, limit), more: rows.length > limit };
}

export const notesRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        projectId: zId.nullable().optional(),
        search: z.string().max(100).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
    )
    .query(({ ctx, input }) => listNotes(ctx, input)),

  add: protectedProcedure
    .input(z.object({ projectId: zId.nullable(), body: zBody }))
    .mutation(async ({ ctx, input }) => {
      if (input.projectId != null) await requireJobModule(ctx, input.projectId);
      const d = await db();
      const [result] = await d
        .insert(userNotes)
        .values({
          userId: ctx.user.id,
          projectId: input.projectId,
          body: input.body,
        });
      return { id: Number((result as { insertId: number }).insertId) };
    }),

  update: protectedProcedure
    .input(z.object({ id: zId, body: zBody }))
    .mutation(async ({ ctx, input }) => {
      const { d, note } = await ownNote(ctx, input.id);
      if (note.body !== input.body)
        await d
          .update(userNotes)
          .set({ body: input.body, editedAt: new Date() })
          .where(eq(userNotes.id, note.id));
      return { ok: true };
    }),

  setPinned: protectedProcedure
    .input(z.object({ id: zId, pinned: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const { d, note } = await ownNote(ctx, input.id);
      await d
        .update(userNotes)
        .set({ pinned: input.pinned })
        .where(eq(userNotes.id, note.id));
      return { ok: true };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const { d, note } = await ownNote(ctx, input.id);
      await d.delete(userNotes).where(eq(userNotes.id, note.id));
      return { ok: true };
    }),
});
