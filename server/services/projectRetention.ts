import { eq, sql } from "drizzle-orm";
import {
  dailyReportPostings,
  productionEvents,
  modelJobs,
  modelWorkspacePieces,
  modelWorkspaceEvents,
  modelWorkspaceReceipts,
  tenantInvitations,
} from "../../drizzle/schema";
import type { ReportTx } from "./dailyPosting";
import { TRPCError } from "@trpc/server";

/** Caller holds the project lock, the same serialization boundary as model/production writers. */
export async function assertProjectHasNoAuditHistory(
  tx: ReportTx,
  projectId: number
) {
  for (const table of [
    tenantInvitations,
    productionEvents,
    modelWorkspacePieces,
    modelWorkspaceEvents,
    modelWorkspaceReceipts,
  ]) {
    const rows = await tx
      .select({ id: table.id })
      .from(table)
      .where(eq(table.projectId, projectId))
      .limit(1)
      .for("update");
    if (rows.length)
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "This job contains retained invitation, production, or model history. Keep it completed or on hold instead of deleting it.",
      });
  }
  const postings = await tx
    .select({ id: dailyReportPostings.id })
    .from(dailyReportPostings)
    .where(
      sql`JSON_EXTRACT(${dailyReportPostings.snapshot}, '$.report.projectId') = ${projectId}`
    )
    .limit(1)
    .for("update");
  const legacy = await tx
    .select({ projectId: modelJobs.projectId })
    .from(modelJobs)
    .where(
      sql`${modelJobs.projectId} = ${projectId} AND COALESCE(JSON_LENGTH(JSON_EXTRACT(${modelJobs.data}, '$.workspace')),0) > 0`
    )
    .limit(1)
    .for("update");
  if (postings.length || legacy.length)
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "This job contains retained audit history. Keep it completed or on hold instead of deleting it.",
    });
}
