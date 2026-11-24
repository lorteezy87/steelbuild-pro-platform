/* Imported model metadata/index API. Files are accepted and served only by modelImportFiles.ts. */
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { modelImportElements, modelImports, users } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { hasPriv, requireJobModule } from "../security/guard";
import { logActivity } from "../services/events";
import {
  findImport,
  importConflict,
  importRow,
  loadImportedPieces,
  lockImport,
  readImportRow,
  reconcileImportedWorkspace,
  type ImportTx,
  type StoredImport,
} from "../services/modelImports";
import {
  IMPORT_ELEMENT_CHUNK,
  MAX_IMPORT_ELEMENTS,
  importElementSchema,
  importMetaSchema,
  importNameSchema,
  importTransformSchema,
  type ImportedPiece,
  type ImportElement,
  type ImportFormat,
  type ImportMeta,
  type ImportStatus,
  type ImportTransform,
} from "@shared/modelImport";

const zId = z.number().int().positive();
export type ModelImportRow = {
  id: number;
  projectId: number;
  name: string;
  format: ImportFormat;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  status: ImportStatus;
  elementCount: number;
  meta: ImportMeta | null;
  transform: ImportTransform;
  visible: boolean;
  errorMessage: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  createdByName: string | null;
  /** Same-origin authenticated file URL: /api/model-imports/:id/file */
  fileUrl: string;
};
const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
const processing = (row: StoredImport) => {
  if (row.status !== "processing" || row.format !== "ifc")
    bad("Only a processing IFC import can save or finish its element index");
};
async function countElements(tx: ImportTx, importId: number): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)` })
    .from(modelImportElements)
    .where(eq(modelImportElements.importId, importId));
  return Number(row.n);
}

export const modelImportsRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(
      async ({
        ctx,
        input,
      }): Promise<{ imports: ModelImportRow[]; canEdit: boolean }> => {
        await requireJobModule(ctx, input.projectId);
        const d = await db();
        const [rows, canEdit] = await Promise.all([
          d
            .select({ row: modelImports, createdByName: users.name })
            .from(modelImports)
            .leftJoin(users, eq(users.id, modelImports.createdBy))
            .where(
              and(
                eq(modelImports.projectId, input.projectId),
                eq(modelImports.isDeleted, false)
              )
            )
            .orderBy(desc(modelImports.createdAt), desc(modelImports.id)),
          hasPriv(ctx, "project.edit", input.projectId),
        ]);
        return {
          imports: rows.map(r => importRow(r.row, r.createdByName)),
          canEdit,
        };
      }
    ),

  elements: protectedProcedure
    .input(
      z.object({
        importId: zId,
        cursor: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      })
    )
    .query(
      async ({
        ctx,
        input,
      }): Promise<{
        elements: (ImportElement & { id: number })[];
        nextCursor: number | null;
      }> => {
        const d = await db(),
          row = await findImport(d, input.importId);
        await requireJobModule(ctx, row.projectId);
        const limit = input.limit ?? 2000;
        const rows = await d
          .select()
          .from(modelImportElements)
          .where(
            and(
              eq(modelImportElements.importId, row.id),
              eq(modelImportElements.projectId, row.projectId),
              gt(modelImportElements.id, input.cursor ?? 0)
            )
          )
          .orderBy(modelImportElements.id)
          .limit(limit + 1);
        const page = rows.slice(0, limit);
        return {
          elements: page.map(el => ({
            ...importElementSchema.parse(el),
            id: el.id,
          })),
          nextCursor: rows.length > limit ? page[page.length - 1].id : null,
        };
      }
    ),

  pieces: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }): Promise<{ pieces: ImportedPiece[] }> => {
      await requireJobModule(ctx, input.projectId);
      return { pieces: await loadImportedPieces(await db(), input.projectId) };
    }),

  saveElements: protectedProcedure
    .input(
      z.object({
        importId: zId,
        elements: z.array(importElementSchema).min(1).max(IMPORT_ELEMENT_CHUNK),
      })
    )
    .mutation(
      async ({ ctx, input }): Promise<{ saved: number; total: number }> => {
        const d = await db(),
          original = await findImport(d, input.importId);
        await requireJobModule(ctx, original.projectId, "project.edit");
        return d.transaction(async tx => {
          const row = await lockImport(tx, original.id, original.projectId);
          processing(row);
          // Last occurrence wins within a chunk, just as a retried later chunk replaces a GlobalId.
          const elements = [
            ...new Map(input.elements.map(el => [el.guid, el])).values(),
          ];
          const existing = await tx
            .select({ guid: modelImportElements.guid })
            .from(modelImportElements)
            .where(
              and(
                eq(modelImportElements.importId, row.id),
                inArray(
                  modelImportElements.guid,
                  elements.map(el => el.guid)
                )
              )
            );
          const total =
            (await countElements(tx, row.id)) +
            elements.length -
            existing.length;
          if (total > MAX_IMPORT_ELEMENTS)
            bad(
              `An import cannot contain more than ${MAX_IMPORT_ELEMENTS.toLocaleString("en-US")} elements`
            );
          const mutable = [
            "ifcType",
            "name",
            "pieceMark",
            "profile",
            "material",
            "lengthFt",
            "weightLb",
            "storey",
            "cx",
            "cy",
            "cz",
          ] as const;
          const set = Object.fromEntries(
            mutable.map(key => [key, sql`values(${sql.identifier(key)})`])
          );
          await tx
            .insert(modelImportElements)
            .values(
              elements.map(el => ({
                ...el,
                importId: row.id,
                projectId: row.projectId,
              }))
            )
            .onDuplicateKeyUpdate({ set });
          await tx
            .update(modelImports)
            .set({
              elementCount: total,
              version: row.version + 1,
              updatedBy: ctx.user.id,
            })
            .where(eq(modelImports.id, row.id));
          return { saved: elements.length, total };
        });
      }
    ),

  finalize: protectedProcedure
    .input(
      z.object({
        importId: zId,
        elementCount: z.number().int().min(0),
        meta: importMetaSchema,
      })
    )
    .mutation(async ({ ctx, input }): Promise<{ import: ModelImportRow }> => {
      const d = await db(),
        original = await findImport(d, input.importId);
      await requireJobModule(ctx, original.projectId, "project.edit");
      const result = await d.transaction(async tx => {
        const row = await lockImport(tx, original.id, original.projectId);
        processing(row);
        const total = await countElements(tx, row.id);
        if (
          input.elementCount > MAX_IMPORT_ELEMENTS ||
          total !== input.elementCount
        )
          bad(
            "The saved element count does not match. Save every chunk before finalizing this import."
          );
        await tx
          .update(modelImports)
          .set({
            status: "ready",
            elementCount: total,
            meta: input.meta,
            errorMessage: null,
            version: row.version + 1,
            updatedBy: ctx.user.id,
          })
          .where(eq(modelImports.id, row.id));
        await reconcileImportedWorkspace(tx, row.projectId, ctx.user.id);
        return readImportRow(tx, row.id);
      });
      await logActivity(ctx, {
        projectId: original.projectId,
        entityType: "modelImport",
        entityId: original.id,
        action: "finalize",
        summary: `Indexed ${result.name}: ${result.elementCount} IFC elements`,
      });
      return { import: result };
    }),

  fail: protectedProcedure
    .input(
      z.object({ importId: zId, message: z.string().trim().min(1).max(500) })
    )
    .mutation(async ({ ctx, input }): Promise<{ ok: true }> => {
      const d = await db(),
        original = await findImport(d, input.importId);
      await requireJobModule(ctx, original.projectId, "project.edit");
      await d.transaction(async tx => {
        const row = await lockImport(tx, original.id, original.projectId);
        processing(row);
        await tx
          .update(modelImports)
          .set({
            status: "failed",
            errorMessage: input.message,
            version: row.version + 1,
            updatedBy: ctx.user.id,
          })
          .where(eq(modelImports.id, row.id));
      });
      await logActivity(ctx, {
        projectId: original.projectId,
        entityType: "modelImport",
        entityId: original.id,
        action: "fail",
        summary: `Could not index ${original.name}: ${input.message}`,
      });
      return { ok: true };
    }),

  update: protectedProcedure
    .input(
      z.object({
        importId: zId,
        expectedVersion: z.number().int().min(1),
        name: importNameSchema.optional(),
        transform: importTransformSchema.optional(),
        visible: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }): Promise<{ import: ModelImportRow }> => {
      const d = await db(),
        original = await findImport(d, input.importId);
      await requireJobModule(ctx, original.projectId, "project.edit");
      const result = await d.transaction(async tx => {
        const row = await lockImport(tx, original.id, original.projectId);
        if (row.version !== input.expectedVersion) importConflict();
        const [changed] = await tx
          .update(modelImports)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.transform !== undefined
              ? { transform: input.transform }
              : {}),
            ...(input.visible !== undefined ? { visible: input.visible } : {}),
            version: row.version + 1,
            updatedBy: ctx.user.id,
          })
          .where(
            and(
              eq(modelImports.id, row.id),
              eq(modelImports.version, input.expectedVersion)
            )
          );
        if (changed.affectedRows !== 1) importConflict();
        return readImportRow(tx, row.id);
      });
      await logActivity(ctx, {
        projectId: original.projectId,
        entityType: "modelImport",
        entityId: original.id,
        action: "update",
        summary: `Updated imported model ${result.name}`,
      });
      return { import: result };
    }),

  remove: protectedProcedure
    .input(
      z.object({ importId: zId, expectedVersion: z.number().int().min(1) })
    )
    .mutation(async ({ ctx, input }): Promise<{ ok: true }> => {
      const d = await db(),
        original = await findImport(d, input.importId);
      await requireJobModule(ctx, original.projectId, "project.edit");
      await d.transaction(async tx => {
        const row = await lockImport(tx, original.id, original.projectId);
        if (row.version !== input.expectedVersion) importConflict();
        const [changed] = await tx
          .update(modelImports)
          .set({
            isDeleted: true,
            visible: false,
            version: row.version + 1,
            updatedBy: ctx.user.id,
          })
          .where(
            and(
              eq(modelImports.id, row.id),
              eq(modelImports.version, input.expectedVersion)
            )
          );
        if (changed.affectedRows !== 1) importConflict();
        await reconcileImportedWorkspace(tx, row.projectId, ctx.user.id);
      });
      await logActivity(ctx, {
        projectId: original.projectId,
        entityType: "modelImport",
        entityId: original.id,
        action: "delete",
        summary: `Deleted imported model ${original.name} (history retained)`,
      });
      return { ok: true };
    }),
});
