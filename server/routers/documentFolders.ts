import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { documentFolders, documents } from "../../drizzle/schema";
import {
  createRefusal,
  folderAndDescendants,
  folderLabel,
  folderName,
  moveRefusal,
  nameTaken,
  type Folder,
} from "../../shared/documentFolders";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { logActivity } from "../services/events";
import { bad, zId } from "./_util";

type Db = Awaited<ReturnType<typeof db>>;

/** Every folder on the job. Read inside the same transaction as a change, so two people cannot both win. */
async function foldersOf(d: Db, projectId: number, lock = false) {
  const query = d
    .select({
      id: documentFolders.id,
      parentId: documentFolders.parentId,
      name: documentFolders.name,
    })
    .from(documentFolders)
    .where(eq(documentFolders.projectId, projectId));
  return (lock ? await query.for("update") : await query) as Folder[];
}

/**
 * Serialises folder changes on one job. Sibling names and nesting depth are checked against the
 * whole tree, so two changes at once could each pass and together break a rule; the job's row is
 * the lock they queue on.
 */
async function lockJob(d: Db, projectId: number) {
  await d.execute(
    sql`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`
  );
}

const cleanName = (raw: string) => {
  const result = folderName(raw);
  if ("error" in result) bad(result.error);
  return result.name;
};

/**
 * Folders for a job's documents: make them, nest them, rename, move and remove them, and file
 * documents in them. Anyone who can see the job can browse; changing needs "Upload documents".
 */
export const documentFoldersRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      const folders = await foldersOf(d, input.projectId);
      const counts = await d
        .select({
          folderId: documents.folderId,
          n: sql<number>`COUNT(*)`,
        })
        .from(documents)
        .where(
          and(
            eq(documents.projectId, input.projectId),
            eq(documents.isDeleted, false)
          )
        )
        .groupBy(documents.folderId);
      const known = new Set(folders.map(f => f.id));
      const direct = new Map<number | null, number>();
      for (const row of counts) {
        // A document whose folder has gone shows at the top level, where it can be found and refiled.
        const at =
          row.folderId != null && known.has(row.folderId) ? row.folderId : null;
        direct.set(at, (direct.get(at) ?? 0) + Number(row.n));
      }
      return {
        folders: folders.map(f => ({
          ...f,
          documents: direct.get(f.id) ?? 0,
          /** Documents in this folder and in every folder inside it. */
          documentsInside: folderAndDescendants(folders, f.id).reduce(
            (n, id) => n + (direct.get(id) ?? 0),
            0
          ),
        })),
        topLevelDocuments: direct.get(null) ?? 0,
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        parentId: zId.nullable().default(null),
        name: z.string().max(400),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "document.upload");
      const name = cleanName(input.name);
      const d = await db();
      const id = await d.transaction(async tx => {
        await lockJob(tx as unknown as Db, input.projectId);
        const folders = await foldersOf(tx as unknown as Db, input.projectId);
        const refusal = createRefusal(folders, input.parentId, name);
        if (refusal) bad(refusal);
        const [row] = await tx
          .insert(documentFolders)
          .values({
            projectId: input.projectId,
            parentId: input.parentId,
            name,
            createdBy: ctx.user.id,
          })
          .$returningId();
        return row.id;
      });
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "documentFolder",
        entityId: id,
        action: "create",
        summary: `created folder ${name}`,
      });
      return { id, name };
    }),

  rename: protectedProcedure
    .input(z.object({ id: zId, name: z.string().max(400) }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [folder] = await d
        .select()
        .from(documentFolders)
        .where(eq(documentFolders.id, input.id))
        .limit(1);
      if (!folder) bad("This folder no longer exists.");
      await requireJobModule(ctx, folder.projectId, "document.upload");
      const name = cleanName(input.name);
      if (name === folder.name) return { ok: true };
      await d.transaction(async tx => {
        await lockJob(tx as unknown as Db, folder.projectId);
        const folders = await foldersOf(tx as unknown as Db, folder.projectId);
        if (!folders.some(f => f.id === folder.id))
          bad("This folder no longer exists.");
        if (nameTaken(folders, folder.parentId ?? null, name, folder.id))
          bad(`A folder named "${name}" is already here.`);
        await tx
          .update(documentFolders)
          .set({ name })
          .where(eq(documentFolders.id, folder.id));
      });
      await logActivity(ctx, {
        projectId: folder.projectId,
        entityType: "documentFolder",
        entityId: folder.id,
        action: "rename",
        summary: `renamed folder ${folder.name} to ${name}`,
      });
      return { ok: true };
    }),

  /** Move a folder, with everything in it, into another folder or to the top level. */
  move: protectedProcedure
    .input(z.object({ id: zId, parentId: zId.nullable() }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [folder] = await d
        .select()
        .from(documentFolders)
        .where(eq(documentFolders.id, input.id))
        .limit(1);
      if (!folder) bad("This folder no longer exists.");
      await requireJobModule(ctx, folder.projectId, "document.upload");
      let to = "Top level";
      await d.transaction(async tx => {
        await lockJob(tx as unknown as Db, folder.projectId);
        const folders = await foldersOf(tx as unknown as Db, folder.projectId);
        const refusal = moveRefusal(folders, folder.id, input.parentId);
        if (refusal) bad(refusal);
        to = folderLabel(folders, input.parentId);
        await tx
          .update(documentFolders)
          .set({ parentId: input.parentId })
          .where(eq(documentFolders.id, folder.id));
      });
      await logActivity(ctx, {
        projectId: folder.projectId,
        entityType: "documentFolder",
        entityId: folder.id,
        action: "move",
        summary: `moved folder ${folder.name} to ${to}`,
      });
      return { ok: true };
    }),

  /**
   * Remove a folder. Nothing in it is deleted: its documents and the folders inside it move up to
   * where the folder was.
   */
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [folder] = await d
        .select()
        .from(documentFolders)
        .where(eq(documentFolders.id, input.id))
        .limit(1);
      if (!folder) return { ok: true, movedDocuments: 0, movedFolders: 0 };
      await requireJobModule(ctx, folder.projectId, "document.upload");
      const up = folder.parentId ?? null;
      const moved = await d.transaction(async tx => {
        await lockJob(tx as unknown as Db, folder.projectId);
        const folders = await foldersOf(tx as unknown as Db, folder.projectId);
        const inside = folders.filter(f => f.parentId === folder.id);
        // Two folders with one name cannot end up side by side: say which, and change nothing.
        const clash = inside.find(f => nameTaken(folders, up, f.name, f.id));
        if (clash)
          bad(
            `"${clash.name}" inside this folder has the same name as a folder it would sit beside. Rename or move one of them first.`
          );
        if (inside.length)
          await tx
            .update(documentFolders)
            .set({ parentId: up })
            .where(
              inArray(
                documentFolders.id,
                inside.map(f => f.id)
              )
            );
        const [docs] = await tx
          .update(documents)
          .set({ folderId: up })
          .where(
            and(
              eq(documents.projectId, folder.projectId),
              eq(documents.folderId, folder.id)
            )
          );
        await tx
          .delete(documentFolders)
          .where(eq(documentFolders.id, folder.id));
        return {
          movedDocuments: Number(
            (docs as { affectedRows?: number }).affectedRows ?? 0
          ),
          movedFolders: inside.length,
        };
      });
      await logActivity(ctx, {
        projectId: folder.projectId,
        entityType: "documentFolder",
        entityId: folder.id,
        action: "delete",
        summary: `removed folder ${folder.name}; its contents moved up`,
      });
      return { ok: true, ...moved };
    }),

  /** File documents in a folder, or at the top level. */
  moveDocuments: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        documentIds: z.array(zId).min(1).max(500),
        folderId: zId.nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "document.upload");
      const d = await db();
      let to = "Top level";
      if (input.folderId != null) {
        const folders = await foldersOf(d, input.projectId);
        if (!folders.some(f => f.id === input.folderId))
          bad("The destination folder no longer exists.");
        to = folderLabel(folders, input.folderId);
      }
      const ids = [...new Set(input.documentIds)];
      const found = await d
        .select({ id: documents.id, name: documents.name })
        .from(documents)
        .where(
          and(
            eq(documents.projectId, input.projectId),
            eq(documents.isDeleted, false),
            inArray(documents.id, ids)
          )
        );
      if (found.length !== ids.length)
        bad("One of these documents is no longer on this job.");
      await d
        .update(documents)
        .set({ folderId: input.folderId })
        .where(
          and(
            eq(documents.projectId, input.projectId),
            inArray(documents.id, ids)
          )
        );
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "document",
        entityId: found[0].id,
        action: "move",
        summary:
          found.length === 1
            ? `moved ${found[0].name} to ${to}`
            : `moved ${found.length} documents to ${to}`,
      });
      return { moved: found.length };
    }),
});

/** For the upload procedure: the folder must be on this job. */
export async function assertFolderOnJob(
  d: Db,
  projectId: number,
  folderId: number | null | undefined
) {
  if (folderId == null) return;
  const [row] = await d
    .select({ id: documentFolders.id })
    .from(documentFolders)
    .where(
      and(
        eq(documentFolders.id, folderId),
        eq(documentFolders.projectId, projectId)
      )
    )
    .limit(1);
  if (!row) bad("The folder this was to go in no longer exists.");
}
