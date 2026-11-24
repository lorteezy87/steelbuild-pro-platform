import type { MPiece } from "@/features/model/space";
import { importPieceLabel, type ImportedPiece } from "@shared/modelImport";

/** Imported entries are reference points, not inferred member geometry. */
export type LiftModelPiece = MPiece & { imported?: ImportedPiece };
export const hasLiftModelPosition = (p: LiftModelPiece) =>
  (!p.imported || p.imported.centre != null) &&
  [...p.p0, ...p.p1, p.z].every(Number.isFinite);

/** Errors (including NOT_IMPLEMENTED, even with cached data) contribute no imported pieces. */
export function mergeLiftModelPieces(
  drawing: MPiece[],
  imported?: ImportedPiece[],
  error?: unknown
): LiftModelPiece[] {
  if (error || !imported?.length) return drawing;
  const pieces = new Map<string, LiftModelPiece>(drawing.map(p => [p.key, p]));
  for (const p of imported) {
    const [x, y, z] = p.centre ?? [NaN, NaN, NaN];
    pieces.set(p.key, {
      key: p.key,
      rid: `import:${p.importId}`,
      pid: p.guid,
      sid: 0,
      sheet: p.importName,
      rev: 0,
      pg: 0,
      a: [0, 0, 0, 0],
      g: 0,
      lvl: p.storey ?? "",
      seq: "",
      k: "beam",
      mark: importPieceLabel(p),
      size: p.profile ?? "",
      len: p.lengthFt ?? 0,
      st: "ok",
      tone: "ok",
      lb:
        p.weightLb != null && Number.isFinite(p.weightLb) && p.weightLb >= 0
          ? p.weightLb
          : null,
      p0: [x, y],
      p1: [x, y],
      z,
      noElev: p.centre == null,
      shape: { t: "box", d: 0, b: 0, unknown: true },
      imported: p,
    });
  }
  return [...pieces.values()];
}
