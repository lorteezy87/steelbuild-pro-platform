/** Read-only evidence collection. Never changes or deletes legacy records. */
import "dotenv/config";
import mysql from "mysql2/promise";
import { writeFile } from "node:fs/promises";

const destination = process.argv[2];
if (!destination || !process.env.DATABASE_URL) {
  throw new Error(
    "Usage: DATABASE_URL=<authorized database> pnpm exec tsx scripts/reconcile-daily-postings.ts <private-output.json>"
  );
}
const db = await mysql.createConnection(process.env.DATABASE_URL);
try {
  await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await db.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
  const queries = {
    reportCounts: `SELECT status, COUNT(*) count FROM daily_reports GROUP BY status`,
    unexpectedTime: `SELECT t.id, t.sourceId reportId, r.status FROM time_entries t LEFT JOIN daily_reports r ON r.id=t.sourceId WHERE t.source='daily_report' AND (r.id IS NULL OR r.status<>'approved')`,
    suspectRepeatedTime: `SELECT sourceId reportId, userId, taskId, timeCodeId, entryDate, hours, costAmount, COUNT(*) copies FROM time_entries WHERE source='daily_report' GROUP BY sourceId,userId,taskId,timeCodeId,entryDate,hours,costAmount HAVING COUNT(*)>1`,
    postingStateMismatch: `SELECT p.id, p.reportId, p.taskId, p.posted, r.status FROM daily_report_progress p LEFT JOIN daily_reports r ON r.id=p.reportId WHERE r.id IS NULL OR (r.status='approved' AND p.posted=0) OR (r.status<>'approved' AND p.posted=1)`,
    crossProjectProgress: `SELECT p.id, p.reportId, p.taskId FROM daily_report_progress p JOIN daily_reports r ON r.id=p.reportId LEFT JOIN tasks t ON t.id=p.taskId WHERE t.id IS NULL OR t.projectId<>r.projectId OR p.projectId<>r.projectId`,
    sequenceDifferences: `SELECT t.id taskId, t.projectId, t.erectedTons storedTons, t.erectedPieces storedPieces, COALESCE(SUM(CASE WHEN r.status='approved' AND p.posted=1 THEN p.tons ELSE 0 END),0) approvedReportTons, COALESCE(SUM(CASE WHEN r.status='approved' AND p.posted=1 THEN p.pieces ELSE 0 END),0) approvedReportPieces FROM tasks t LEFT JOIN daily_report_progress p ON p.taskId=t.id LEFT JOIN daily_reports r ON r.id=p.reportId WHERE t.kind='sequence' AND NOT EXISTS (SELECT 1 FROM tasks child WHERE child.parentId=t.id) GROUP BY t.id,t.projectId,t.erectedTons,t.erectedPieces HAVING ABS(storedTons-approvedReportTons)>0.000000001 OR storedPieces<>approvedReportPieces`,
  };
  const results: Record<string, unknown> = {};
  for (const [name, sql] of Object.entries(queries)) {
    const [rows] = await db.query(sql);
    results[name] = rows;
  }
  const [bridgeTables] = await db.query<mysql.RowDataPacket[]>(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='production_events'"
  );
  if (bridgeTables.length) {
    const bridgeQueries = {
      bridgeLinkMismatch: `SELECT e.id eventId,e.reportId,e.taskId,e.status,p.id progressId FROM production_events e LEFT JOIN daily_report_progress p ON p.productionEventId=e.id LEFT JOIN daily_reports r ON r.id=e.reportId WHERE (e.status='void' AND p.id IS NOT NULL) OR (e.status<>'void' AND (p.id IS NULL OR p.reportId<>e.reportId OR p.taskId<>e.taskId OR p.projectId<>e.projectId OR ABS(p.tons-e.tons)>0.000000001 OR p.pieces<>e.pieces OR r.id IS NULL OR (e.status='approved')<>(r.status='approved') OR p.posted<>(e.status='approved')))`,
      bridgeWeightCoverage: `SELECT projectId,status,COUNT(*) pieces,SUM(weightLb IS NULL) unknownWeights,SUM(tons) knownShortTons FROM production_events GROUP BY projectId,status`,
      bridgeClaimMismatch: `SELECT id,reportId,status FROM production_events WHERE (status='void' AND activePieceKey IS NOT NULL) OR (status<>'void' AND (activePieceKey IS NULL OR BINARY activePieceKey<>BINARY pieceKey))`,
      legacyUnlinkedProduction: `SELECT p.reportId,p.taskId,SUM(p.tons) tons,SUM(p.pieces) pieces FROM daily_report_progress p WHERE p.productionEventId IS NULL GROUP BY p.reportId,p.taskId`,
    };
    for (const [name, sql] of Object.entries(bridgeQueries))
      results[name] = (await db.query(sql))[0];
  } else
    results.bridgeSchema =
      "Migration 0011 not applied; bridge checks unavailable";
  await db.commit();
  await writeFile(
    destination,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        classification:
          "Suspected discrepancies requiring human review; not automatic corrections",
        caveats: [
          "Repeated time can be legitimate multiple crew lines.",
          "Sequence differences compare leaf sequences only and may include intentional manual/legacy quantities.",
          "Legacy unlinked quantities are not automatically mapped to pieces. Model milestone observations and changed source identities require operator reconciliation; no history is overwritten.",
          "Output contains internal IDs and costs; keep private and do not include it in public source archives.",
        ],
        results,
      },
      null,
      2
    ),
    { flag: "wx", mode: 0o600 }
  );
  console.log(
    "Read-only reconciliation completed. Review the private output before proposing any corrections."
  );
} finally {
  await db.end();
}
