import { and, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  dailyReports,
  dailyReportProgress,
  productionEvents,
  projects,
  tasks,
} from "../../drizzle/schema";
import { productionCatalog } from "./productionCatalog";
import { lockReport, type ReportTx } from "./dailyPosting";
import { bad } from "../routers/_util";
export type CaptureInput = {
  projectId: number;
  reportId: number;
  taskId: number;
  workDate: string;
  expectedRevision: number;
  requestId: string;
  pieces: { key: string; fingerprint: string }[];
};
function conflict(message: string): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
export async function captureProduction(
  tx: ReportTx,
  input: CaptureInput,
  userId: number
) {
  const report = await lockReport(tx, input.reportId, input.projectId);
  // All model writers use this project lock; source identity and weight stay stable through capture.
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, input.projectId))
    .for("update");
  if (!project) bad("Job not found");
  const replay = await tx
    .select()
    .from(productionEvents)
    .where(
      and(
        eq(productionEvents.projectId, input.projectId),
        eq(productionEvents.requestId, input.requestId)
      )
    );
  if (replay.length) {
    if (
      replay.length !== input.pieces.length ||
      replay.some(
        e =>
          e.createdBy !== userId ||
          e.reportId !== input.reportId ||
          e.taskId !== input.taskId ||
          e.workDate !== input.workDate ||
          !input.pieces.some(
            p => p.key === e.pieceKey && p.fingerprint === e.fingerprint
          )
      )
    )
      conflict("Capture request ID was used for different inputs");
    return {
      ids: replay.map(e => e.id),
      replayed: true,
      revision: report.revision,
    };
  }
  if (report.status !== "draft" && report.status !== "rejected")
    bad("Capture requires a draft or returned daily report");
  if (report.revision !== input.expectedRevision)
    conflict("Daily report changed; refresh before capturing pieces");
  if (report.reportDate !== input.workDate)
    bad("Work date must match the daily report date");
  if (new Set(input.pieces.map(p => p.key)).size !== input.pieces.length)
    bad("Select each piece only once");
  const [task] = await tx
    .select()
    .from(tasks)
    .where(eq(tasks.id, input.taskId))
    .for("update");
  if (!task || task.projectId !== input.projectId || task.kind !== "sequence")
    bad("Select a sequence belonging to this job");
  const children = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.parentId, task.id))
    .limit(1)
    .for("update");
  if (children.length) bad("Production must be captured to a leaf sequence");
  const existing = await tx
    .select()
    .from(productionEvents)
    .where(
      and(
        eq(productionEvents.projectId, input.projectId),
        inArray(
          productionEvents.activePieceKey,
          input.pieces.map(p => p.key)
        )
      )
    );
  if (existing.length)
    conflict(
      `Piece already captured on daily report ${existing[0].reportId}; reopen and void that contribution before recapturing`
    );
  const catalog = await productionCatalog(
    tx,
    input.projectId,
    input.pieces.map(p => p.key)
  );
  const ids: number[] = [];
  for (const requested of input.pieces) {
    const piece = catalog.get(requested.key);
    if (
      !piece ||
      piece.fingerprint !== requested.fingerprint ||
      piece.sourceStale
    )
      conflict(
        "Piece source changed or is unavailable; refresh the model before capturing"
      );
    const raw = piece.imported?.weightLb ?? piece.geometry?.lb ?? null;
    const weightLb =
      raw != null && Number.isFinite(raw) && raw > 0 ? raw : null;
    const tons = weightLb == null ? 0 : weightLb / 2000;
    const [{ id }] = await tx
      .insert(productionEvents)
      .values({
        projectId: input.projectId,
        reportId: report.id,
        taskId: task.id,
        requestId: input.requestId,
        pieceKey: piece.key,
        activePieceKey: piece.key,
        fingerprint: piece.fingerprint,
        name: piece.name,
        workDate: input.workDate,
        weightLb,
        tons,
        pieces: 1,
        status: "draft",
        createdBy: userId,
        sourceSnapshot: {
          name: piece.name,
          scope: piece.scope,
          estimated: piece.estimated,
          weightSource: piece.imported ? "imported IFC" : "model catalog",
          unknownWeight: weightLb == null,
        },
      })
      .$returningId();
    await tx
      .insert(dailyReportProgress)
      .values({
        reportId: report.id,
        projectId: input.projectId,
        taskId: task.id,
        reportDate: input.workDate,
        tons,
        pieces: 1,
        productionEventId: id,
        note: `${weightLb == null ? "[unknown-weight] " : ""}${piece.name}`.slice(
          0,
          500
        ),
        posted: false,
      });
    ids.push(id);
  }
  await tx
    .update(dailyReports)
    .set({ revision: sql`${dailyReports.revision}+1` })
    .where(eq(dailyReports.id, report.id));
  return { ids, replayed: false, revision: report.revision + 1 };
}
export async function voidProduction(
  tx: ReportTx,
  input: {
    projectId: number;
    reportId: number;
    eventId: number;
    expectedRevision: number;
    reason: string;
  },
  userId: number
) {
  const report = await lockReport(tx, input.reportId, input.projectId);
  const [event] = await tx
    .select()
    .from(productionEvents)
    .where(
      and(
        eq(productionEvents.id, input.eventId),
        eq(productionEvents.reportId, report.id),
        eq(productionEvents.projectId, input.projectId)
      )
    )
    .for("update");
  if (!event) bad("Contribution not found on this report");
  if (event.status === "void") return { ok: true, revision: report.revision };
  if (report.status !== "draft" && report.status !== "rejected")
    bad("Reopen the report before voiding a contribution");
  if (report.revision !== input.expectedRevision)
    conflict("Daily report changed; refresh before voiding");
  const linked = await tx
    .select()
    .from(dailyReportProgress)
    .where(eq(dailyReportProgress.productionEventId, event.id));
  if (linked.some(row => row.posted))
    bad("Reopen the approved report before voiding its posted contribution");
  await tx
    .delete(dailyReportProgress)
    .where(eq(dailyReportProgress.productionEventId, event.id));
  await tx
    .update(productionEvents)
    .set({
      status: "void",
      activePieceKey: null,
      voidedBy: userId,
      voidedAt: new Date(),
      voidReason: input.reason,
    })
    .where(eq(productionEvents.id, event.id));
  await tx
    .update(dailyReports)
    .set({ revision: sql`${dailyReports.revision}+1` })
    .where(eq(dailyReports.id, report.id));
  return { ok: true, revision: report.revision + 1 };
}
