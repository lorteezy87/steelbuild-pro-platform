import { migrateModelHistory } from "./modelHistory";
import { modelWorkspacePieces } from "../../drizzle/schema";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  modelImportElements,
  modelImports,
  modelJobs,
  projects,
  users,
} from "../../drizzle/schema";
import {
  applyImportTransform,
  defaultImportTransform,
  guidOfImportKey,
  importMetaSchema,
  importPieceFingerprint,
  importPieceKey,
  importPieceLabel,
  importTransformSchema,
  type ImportedPiece,
} from "@shared/modelImport";
import { workspaceSchema } from "@shared/workspace";
import type { Db } from "../db";
import type { ModelImportRow } from "../routers/modelImports";

export type ImportTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | ImportTx;
export type StoredImport = typeof modelImports.$inferSelect;

export function importRow(
  row: StoredImport,
  createdByName: string | null = null
): ModelImportRow {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    format: row.format as ModelImportRow["format"],
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    status: row.status as ModelImportRow["status"],
    elementCount: row.elementCount,
    meta: row.meta == null ? null : importMetaSchema.parse(row.meta),
    transform: importTransformSchema.parse(
      row.transform ?? defaultImportTransform()
    ),
    visible: row.visible,
    errorMessage: row.errorMessage,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdByName,
    fileUrl: `/api/model-imports/${row.id}/file`,
  };
}

export const importNotFound = (): never => {
  throw new TRPCError({ code: "NOT_FOUND", message: "Model import not found" });
};
export const importConflict = (): never => {
  throw new TRPCError({
    code: "CONFLICT",
    message: "This model import changed — reload and try again",
  });
};

export async function findImport(
  d: Reader,
  importId: number
): Promise<StoredImport> {
  const [row] = await d
    .select()
    .from(modelImports)
    .where(
      and(eq(modelImports.id, importId), eq(modelImports.isDeleted, false))
    )
    .limit(1);
  return row ?? importNotFound();
}

/** All model writes use project → import lock order, including workspace events. */
export async function lockImportProject(tx: ImportTx, projectId: number) {
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
    .for("update");
  if (!project) importNotFound();
}
export async function lockImport(
  tx: ImportTx,
  importId: number,
  projectId: number
) {
  await lockImportProject(tx, projectId);
  const [row] = await tx
    .select()
    .from(modelImports)
    .where(
      and(
        eq(modelImports.id, importId),
        eq(modelImports.projectId, projectId),
        eq(modelImports.isDeleted, false)
      )
    )
    .limit(1)
    .for("update");
  return row ?? importNotFound();
}
export async function readImportRow(
  d: Reader,
  importId: number
): Promise<ModelImportRow> {
  const [result] = await d
    .select({ row: modelImports, createdByName: users.name })
    .from(modelImports)
    .leftJoin(users, eq(users.id, modelImports.createdBy))
    .where(
      and(eq(modelImports.id, importId), eq(modelImports.isDeleted, false))
    )
    .limit(1);
  if (!result) return importNotFound();
  return importRow(result.row, result.createdByName);
}

export type PieceSource = {
  row: StoredImport;
  element: typeof modelImportElements.$inferSelect;
};
/** Sorted input is newest first (createdAt, then id); hidden layers still participate in tracking. */
export function importedPiecesFromRows(rows: PieceSource[]): ImportedPiece[] {
  const seen = new Set<string>();
  const pieces: ImportedPiece[] = [];
  for (const { row, element: el } of rows) {
    if (seen.has(el.guid)) continue;
    seen.add(el.guid);
    pieces.push({
      key: importPieceKey(el.guid),
      fingerprint: importPieceFingerprint(row.id, el),
      importId: row.id,
      importName: row.name,
      guid: el.guid,
      ifcType: el.ifcType,
      name: el.name,
      pieceMark: el.pieceMark,
      profile: el.profile,
      material: el.material,
      lengthFt: el.lengthFt,
      weightLb: el.weightLb,
      storey: el.storey,
      centre:
        el.cx == null || el.cy == null || el.cz == null
          ? null
          : applyImportTransform(
              importTransformSchema.parse(
                row.transform ?? defaultImportTransform()
              ),
              [el.cx, el.cy, el.cz]
            ),
    });
  }
  return pieces;
}

/** Optional guid filter avoids loading the full (potentially 200k-element) index for stage actions. */
export async function loadImportedPieces(
  d: Reader,
  projectId: number,
  guids?: string[]
): Promise<ImportedPiece[]> {
  if (guids && !guids.length) return [];
  const rows = await d
    .select({ row: modelImports, element: modelImportElements })
    .from(modelImportElements)
    .innerJoin(modelImports, eq(modelImports.id, modelImportElements.importId))
    .where(
      and(
        eq(modelImports.projectId, projectId),
        eq(modelImportElements.projectId, projectId),
        eq(modelImports.isDeleted, false),
        eq(modelImports.status, "ready"),
        eq(modelImports.format, "ifc"),
        guids ? inArray(modelImportElements.guid, guids) : undefined
      )
    )
    .orderBy(
      desc(modelImports.createdAt),
      desc(modelImports.id),
      modelImportElements.id
    );
  return importedPiecesFromRows(rows);
}

/**
 * Erection identity is GlobalId, not the uploaded revision. Keep stages immediately current after
 * finalization/removal (including the client's existing recordCurrent checks), without changing the
 * workspace/journal format or historical event fingerprints. Caller already holds the project lock.
 */
export async function reconcileImportedWorkspace(
  tx: ImportTx,
  projectId: number,
  userId: number
) {
  const job = await migrateModelHistory(tx, projectId);
  if (!job) return;
  const rows = await tx
    .select()
    .from(modelWorkspacePieces)
    .where(eq(modelWorkspacePieces.projectId, projectId));
  const workspace = workspaceSchema.parse(
    Object.fromEntries(rows.map(r => [r.pieceKey, r.state]))
  );
  const guids = Object.keys(workspace)
    .map(guidOfImportKey)
    .filter((guid): guid is string => guid !== null);
  let changed = false;
  for (let i = 0; i < guids.length; i += 500)
    for (const piece of await loadImportedPieces(
      tx,
      projectId,
      guids.slice(i, i + 500)
    )) {
      const old = workspace[piece.key];
      if (!old || old.fingerprint === piece.fingerprint) continue;
      await tx
        .update(modelWorkspacePieces)
        .set({
          state: {
            ...old,
            name: importPieceLabel(piece).slice(0, 250),
            fingerprint: piece.fingerprint,
          },
        })
        .where(
          and(
            eq(modelWorkspacePieces.projectId, projectId),
            eq(modelWorkspacePieces.pieceKey, piece.key)
          )
        );
      changed = true;
    }
  if (changed)
    await tx
      .update(modelJobs)
      .set({ version: job.version + 1, updatedBy: userId })
      .where(eq(modelJobs.projectId, projectId));
}
