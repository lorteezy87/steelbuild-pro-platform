import { loadWorkspace, migrateModelHistory } from "./modelHistory";
import { eq, inArray } from "drizzle-orm";
import {
  drawingRevisions,
  drawingSheets,
  modelReads,
} from "../../drizzle/schema";
import { jobData, readData } from "../routers/model";
import {
  MD,
  type SheetLite,
  type ReadRec,
} from "../../client/src/features/model/domain";
import { buildWorkspaceCatalog } from "../../client/src/features/model/workspaceModel";
import { guidOfImportKey } from "../../shared/modelImport";
import { loadImportedPieces } from "./modelImports";
import type { ReportTx } from "./dailyPosting";

/** Server catalog reconstructed from persisted source data; never accept client weights. */
export async function productionCatalog(
  tx: ReportTx,
  projectId: number,
  keys: string[]
) {
  const job = await migrateModelHistory(tx, projectId);
  const data = jobData.parse(job?.data ?? {});
  data.workspace = await loadWorkspace(tx, projectId, keys);
  const sheets = await tx
    .select()
    .from(drawingSheets)
    .where(eq(drawingSheets.projectId, projectId));
  const revisions = sheets.length
    ? await tx
        .select()
        .from(drawingRevisions)
        .where(
          inArray(
            drawingRevisions.sheetId,
            sheets.map(s => s.id)
          )
        )
    : [];
  const lite: SheetLite[] = sheets.map(s => ({
    id: s.id,
    sheet: s.sheetNumber,
    title: s.title,
    seq: s.sequenceTaskId ? String(s.sequenceTaskId) : "",
    revs: revisions
      .filter(r => r.sheetId === s.id)
      .map(r => ({
        identity:
          r.fileKey || r.url || r.previewKey || r.previewUrl || undefined,
        n: r.number,
        state: r.state,
        pdf: !(r.mimeType ?? "").startsWith("image/")
          ? r.fileKey || r.url
          : null,
        img:
          r.previewKey ||
          r.previewUrl ||
          ((r.mimeType ?? "").startsWith("image/") ? r.fileKey || r.url : null),
      })),
  }));
  const reads = await tx
    .select()
    .from(modelReads)
    .where(eq(modelReads.projectId, projectId));
  const recs: ReadRec[] = reads.map(r => ({
    ...readData.parse(r.data),
    key: MD.idOf(r.sheetId, r.rev, r.page),
    id: r.id,
    sid: r.sheetId,
    rev: r.rev,
    pg: r.page,
    v: r.readerVersion,
    version: r.version,
    by: r.readBy,
    at: "",
  }));
  const guids = keys
    .map(guidOfImportKey)
    .filter((v): v is string => v !== null);
  const imported = guids.length
    ? await loadImportedPieces(tx, projectId, guids)
    : [];
  return new Map(
    buildWorkspaceCatalog(lite, recs, MD.cleanSettings(data), imported).map(
      p => [p.key, p]
    )
  );
}
