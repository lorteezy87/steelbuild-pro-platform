// Explicit opt-in synthetic drill. Never points at an existing application database.
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile, cp } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

if (process.env.REPAIR_DRILL_MYSQL !== "mysql://root@127.0.0.1:33079")
  throw new Error(
    "Requires the dedicated disposable loopback MySQL instance; this drill is not for customer databases."
  );
const stamp = Date.now();
const names = [
  `keystone_restore_source_${stamp}`,
  `keystone_restore_target_${stamp}`,
];
const root = path.resolve(process.argv[2] || "../restore-drill");
const admin = await mysql.createConnection(process.env.REPAIR_DRILL_MYSQL);
const sock =
  process.env.REPAIR_DRILL_SOCKET || "/tmp/keystone-posting-test/mysql.sock";
if (!/^\/tmp\/keystone-[a-z-]+\/mysql\.sock$/.test(sock))
  throw new Error("Only disposable keystone test sockets are supported");
const start = performance.now();
const hash = data => createHash("sha256").update(data).digest("hex");
try {
  for (const name of names) await admin.query(`CREATE DATABASE \`${name}\``);
  const source = await mysql.createConnection(
    `${process.env.REPAIR_DRILL_MYSQL}/${names[0]}`
  );
  try {
    await migrate(drizzle(source), { migrationsFolder: "./drizzle" });
    await source.query(
      "INSERT INTO users(openId,name,role,accessType) VALUES('synthetic-restore-user','Synthetic test user','admin','full')"
    );
    await source.query(
      "INSERT INTO projects(name,code,totalTons,totalPieces) VALUES('Synthetic restore job','RESTORE-ONLY',10,5)"
    );
    await source.query(
      "INSERT INTO daily_reports(projectId,reportDate,status,workPerformed,createdBy) VALUES(1,'2026-01-01','draft','Synthetic fixture, not customer data',1)"
    );
    await source.query(
      "INSERT INTO tasks(projectId,name,kind) VALUES(1,'Synthetic sequence','sequence')"
    );
    await source.query(
      "INSERT INTO production_events(projectId,reportId,taskId,requestId,pieceKey,activePieceKey,fingerprint,name,workDate,weightLb,tons,sourceSnapshot,createdBy) VALUES(1,1,1,'synthetic-restore-request','ifc:restore-piece','ifc:restore-piece','fixture-fingerprint','Synthetic piece','2026-01-01',8,0.004,JSON_OBJECT('synthetic',true),1)"
    );
    await source.query(
      "INSERT INTO daily_report_progress(reportId,projectId,taskId,reportDate,tons,pieces,productionEventId) VALUES(1,1,1,'2026-01-01',0.004,1,1)"
    );
    await source.query(
      "INSERT INTO offline_operation_receipts(userId,operationId,kind,payloadHash,response) VALUES(1,'00000000-0000-4000-8000-000000000001','daily.save',REPEAT('a',64),JSON_OBJECT('id',1,'revision',1))"
    );
    await source.query(
      "INSERT INTO tenant_membership_audit(tenantId,operatorName,action,openId,reason,verificationReference,afterState) VALUES('synthetic-restore','synthetic-operator','grant','synthetic-restore-user','restore fixture','synthetic verification',JSON_OBJECT('isActive',true))"
    );
    await source.query(
      "INSERT INTO model_workspace_pieces(projectId,pieceKey,state) VALUES(1,'ifc:restore-piece',JSON_OBJECT('events',JSON_ARRAY(),'stages',JSON_OBJECT('erected',true)))"
    );
    await source.query(
      "INSERT INTO model_workspace_events(projectId,pieceKey,event) VALUES(1,'ifc:restore-piece',JSON_OBJECT('by',1,'at','2026-01-01T00:00:00Z'))"
    );
    await source.query(
      "INSERT INTO model_workspace_receipts(projectId,requestId,payloadHash,version) VALUES(1,'restore-history-operation',REPEAT('b',64),1)"
    );
    await source.query(
      "INSERT INTO tenant_invitations(tokenHash,email,roleKey,projectId,expiresAt,createdBy,status) VALUES(REPEAT('c',64),'synthetic@example.invalid','foreman',1,'2026-01-01',1,'revoked')"
    );
    await source.query(
      "INSERT INTO webhooks(id,name,url,secret,events,isActive) VALUES(1,'Synthetic disabled hook','https://example.invalid/never-send','synthetic-only',JSON_ARRAY('fixture'),false)"
    );
    await source.query(
      "INSERT INTO webhook_deliveries(webhookId,deliveryId,event,payload,attempts,claimToken,claimedAt,leaseExpiresAt) VALUES(1,'synthetic-restore-delivery','fixture',JSON_OBJECT('synthetic',true),1,'synthetic-restore-claim',CURRENT_TIMESTAMP,DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 120 SECOND))"
    );
    await source.query(
      "INSERT INTO reports(id,name,ownerId,config) VALUES(1,'Synthetic report',1,JSON_OBJECT('source','projects'))"
    );
    await source.query(
      "INSERT INTO report_schedules(id,reportId,ownerId,frequency,dayOfWeek,recipientIds,nextRunAt) VALUES(1,1,1,'weekly',1,JSON_ARRAY(1),CURRENT_TIMESTAMP)"
    );
    await source.query(
      "INSERT INTO report_schedule_runs(id,scheduleId,dueAt,revision,token,leaseUntil,status,attempts) VALUES(1,1,CURRENT_TIMESTAMP,REPEAT('d',64),'synthetic-report-claim',DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 300 SECOND),'pending',1)"
    );
    await source.query(
      "INSERT INTO report_snapshots(id,reportId,scheduleId,userId,reportName,config,result,rowCount) VALUES(1,1,1,1,'Synthetic report',JSON_OBJECT('source','projects'),JSON_OBJECT('rows',JSON_ARRAY(),'totalRows',0),0)"
    );
    await source.query(
      "INSERT INTO notifications(id,userId,title) VALUES(1,1,'Synthetic report snapshot')"
    );
    await source.query(
      "INSERT INTO report_schedule_receipts(runId,userId,snapshotId,notificationId,status) VALUES(1,1,1,1,'delivered')"
    );
    await source.query(
      "INSERT INTO daily_report_postings(reportId,action,actorId,snapshot,recomputeAttempts,recomputeFailedAt,recomputeError) VALUES(1,'approve',1,JSON_OBJECT('report',JSON_OBJECT('projectId',1)),5,CURRENT_TIMESTAMP,'Synthetic failed projection')"
    );
    await source.query(
      "INSERT INTO documents(projectId,name) VALUES(1,'Synthetic fixture')"
    );
    await source.query(
      "INSERT INTO document_versions(documentId,revision,fileKey,url,fileName) VALUES(1,'0','documents/1/drill.txt','/manus-storage/documents/1/drill.txt','drill.txt')"
    );
  } finally {
    await source.end();
  }
  await mkdir(path.join(root, "original", "documents", "1"), {
    recursive: true,
  });
  await writeFile(
    path.join(root, "original", "documents", "1", "drill.txt"),
    "Synthetic associated document for restore verification.\n"
  );
  const dump = execFileSync(
    "wsl",
    [
      "-d",
      "Ubuntu",
      "-u",
      "root",
      "--",
      "mysqldump",
      `--socket=${sock}`,
      "--single-transaction",
      "--no-tablespaces",
      "--set-gtid-purged=OFF",
      names[0],
    ],
    { maxBuffer: 32 * 1024 * 1024 }
  );
  // Keep the dump outside deliverables; restore into the second fresh database only.
  await writeFile(path.join(root, "synthetic-database.sql"), dump);
  execFileSync(
    "wsl",
    ["-d", "Ubuntu", "-u", "root", "--", "mysql", `--socket=${sock}`, names[1]],
    { input: dump, maxBuffer: 32 * 1024 * 1024 }
  );
  await cp(path.join(root, "original"), path.join(root, "restored"), {
    recursive: true,
  });
  const [tables] = await admin.query(
    "SELECT TABLE_NAME name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME",
    [names[0]]
  );
  let records = 0;
  for (const { name } of tables) {
    const [a] = await admin.query(`SELECT * FROM \`${names[0]}\`.\`${name}\``);
    const [b] = await admin.query(`SELECT * FROM \`${names[1]}\`.\`${name}\``);
    const normalized = rows =>
      JSON.stringify(rows.map(r => JSON.stringify(r)).sort());
    if (normalized(a) !== normalized(b))
      throw new Error(`Restore mismatch in ${name}`);
    records += a.length;
  }
  const before = hash(
    await readFile(path.join(root, "original", "documents", "1", "drill.txt"))
  );
  const after = hash(
    await readFile(path.join(root, "restored", "documents", "1", "drill.txt"))
  );
  if (before !== after) throw new Error("Associated file hash mismatch");
  console.log(
    JSON.stringify(
      {
        status: "passed",
        tables: tables.length,
        records,
        associatedFiles: 1,
        fileSha256: after,
        elapsedMs: Math.round(performance.now() - start),
        scope:
          "Synthetic tiny fixture and local copy; not production volume, encrypted backup storage, retention or operational RTO/RPO verification.",
      },
      null,
      2
    )
  );
} finally {
  for (const name of names)
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
  await admin.end();
}
