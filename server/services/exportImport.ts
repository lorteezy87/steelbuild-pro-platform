/**
 * One-time import of an administrative data export (Admin → Export, CSV archive)
 * into an empty single-company deployment.
 *
 * Triggered at startup by IMPORT_EXPORT_KEY (an object key in the backup bucket,
 * encrypted with BACKUP_ENCRYPTION_KEY in the same SBBK1 format as backups and
 * containing a gzip tar of the export CSVs). Safety:
 *   - refuses when the database already has jobs (unless IMPORT_FORCE=true)
 *   - takes a fresh off-site backup first and aborts if that fails
 *   - imports everything in one transaction (all or nothing)
 *   - records settings["data_import:<sha256>"] so a redeploy never re-imports
 *
 * Export CSVs carry IDs; rows are upserted by primary key so references stay intact.
 * Binary files (drawing PDFs, IFC models, photos) are not part of the export.
 */
import { createDecipheriv, createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import mysql from "mysql2/promise";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { backupConfig, runOffsiteBackup, s3Client } from "./offsiteBackup";

/** Export file → live table. Files not listed (and `bids`, which duplicates workflow_items) are skipped. */
export const TABLE_MAP: Record<string, string> = {
  users: "users",
  companies: "companies",
  contacts: "contacts",
  equipment: "equipment",
  crews: "crews",
  crew_members: "crew_members",
  time_codes: "time_codes",
  expense_codes: "expense_codes",
  workflow_apps: "wf_apps",
  workflow_states: "wf_states",
  workflow_transitions: "wf_transitions",
  workflow_field_definitions: "custom_field_defs",
  jobs: "projects",
  tasks_sequences: "tasks",
  dependencies: "task_dependencies",
  assignments: "task_assignments",
  deliveries: "deliveries",
  equipment_bookings: "equipment_bookings",
  daily_reports: "daily_reports",
  daily_report_crew: "daily_report_crew",
  daily_report_equipment: "daily_report_equipment",
  daily_report_progress: "daily_report_progress",
  time_entries: "time_entries",
  expense_reports: "expense_reports",
  expenses: "expenses",
  workflow_items: "wf_items",
  workflow_events: "wf_events",
  comments: "comments",
  documents: "documents",
  drawing_sets: "drawing_sets",
  drawing_sheets: "drawing_sheets",
  drawing_revisions: "drawing_revisions",
  model_jobs: "model_jobs",
  model_reads: "model_reads",
  model_imports: "model_imports",
  model_import_elements: "model_import_elements",
  reports: "reports",
  dashboards: "dashboards",
  dashboard_templates: "dashboard_templates",
};

// ---------- CSV (RFC 4180) ----------
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter(r => !(r.length === 1 && r[0] === ""));
}

export function readCsvObjects(text: string): Record<string, string>[] {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  return body.map(r =>
    Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]))
  );
}

/** Undo the export's spreadsheet-formula guard (apostrophe before = + - @ TAB CR). */
export const unguard = (s: string) =>
  s.length > 1 && s[0] === "'" && "=+-@\t\r".includes(s[1]) ? s.slice(1) : s;

type Column = {
  name: string;
  dataType: string;
  columnType: string;
  nullable: boolean;
  hasDefault: boolean;
  extra: string;
};

/** Convert one CSV cell to a value for the live column, or `undefined` to leave the column at its default. */
export function convertCell(raw: string, col: Column): unknown {
  const v = unguard(raw);
  if (v === "") {
    if (col.nullable) return null;
    if (col.hasDefault || /auto_increment|DEFAULT_GENERATED/i.test(col.extra))
      return undefined;
    return /char|text|enum/.test(col.dataType) ? "" : undefined;
  }
  if (col.columnType === "tinyint(1)" || col.dataType === "boolean") {
    if (v === "true") return 1;
    if (v === "false") return 0;
  }
  if (col.dataType === "datetime" || col.dataType === "timestamp") {
    const d = new Date(v);
    if (Number.isNaN(d.getTime()))
      throw new Error(`Invalid date/time "${v}" for ${col.name}`);
    return d.toISOString().slice(0, 23).replace("T", " ");
  }
  if (col.dataType === "date") return v.slice(0, 10);
  return v;
}

// ---------- custom field values flattened into workflow items ----------
type FieldDef = {
  id: number;
  entityType: string;
  key: string;
  fieldType: string;
};

export function customValue(
  raw: string,
  def: FieldDef
): {
  value: unknown;
  numValue: number | null;
  textValue: string | null;
} | null {
  const v = unguard(raw);
  if (v === "") return null;
  let value: unknown = v;
  switch (def.fieldType) {
    case "number":
      value = Math.round(Number(v));
      break;
    case "currency":
      value = Number(v);
      break;
    case "user":
      value = Number(v);
      break;
    case "boolean":
      value = v === "true";
      break;
    case "multiselect":
      try {
        const parsed = JSON.parse(v);
        value = Array.isArray(parsed) ? parsed.map(String) : [String(parsed)];
      } catch {
        value = v
          .split(",")
          .map(s => s.trim())
          .filter(Boolean);
      }
      break;
  }
  if (typeof value === "number" && !Number.isFinite(value)) value = v;
  const numValue =
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const textValue = Array.isArray(value)
    ? value.join(",").slice(0, 500)
    : String(value).slice(0, 500);
  return { value, numValue, textValue };
}

// ---------- import ----------
export async function importExportDirectory(
  databaseUrl: string,
  dir: string,
  opts: { force?: boolean; marker: string }
) {
  const conn = await mysql.createConnection({
    uri: databaseUrl,
    dateStrings: true,
  });
  const summary: Record<string, number> = {};
  const notes: string[] = [];
  try {
    await conn.query("SET SESSION time_zone = '+00:00'");
    const [[{ n: existingJobs }]] = await conn.query<any[]>(
      "SELECT COUNT(*) AS n FROM projects"
    );
    if (Number(existingJobs) > 0 && !opts.force)
      throw new Error(
        `Database already has ${existingJobs} job(s); refusing to import (set IMPORT_FORCE=true to override)`
      );
    const [already] = await conn.query<any[]>(
      "SELECT 1 FROM settings WHERE `key` = ?",
      [opts.marker]
    );
    if (already.length) return { skipped: true as const, summary, notes };

    const [colRows] = await conn.query<any[]>(
      "SELECT TABLE_NAME t, COLUMN_NAME c, DATA_TYPE dt, COLUMN_TYPE ct, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()"
    );
    const schema = new Map<string, Map<string, Column>>();
    for (const r of colRows) {
      if (!schema.has(r.t)) schema.set(r.t, new Map());
      schema.get(r.t)!.set(r.c, {
        name: r.c,
        dataType: String(r.dt).toLowerCase(),
        columnType: String(r.ct).toLowerCase(),
        nullable: r.n === "YES",
        hasDefault: r.d !== null,
        extra: String(r.e ?? ""),
      });
    }
    const files = new Set(await readdir(dir));
    const load = async (name: string) =>
      files.has(`${name}.csv`)
        ? readCsvObjects(await readFile(path.join(dir, `${name}.csv`), "utf8"))
        : [];

    await conn.beginTransaction();
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");

    // Users: keep the signed-in administrator's identity (id, email, openId, login); add everyone else.
    const [liveUsers] = await conn.query<any[]>("SELECT id, email FROM users");
    const liveIds = new Set(liveUsers.map((u: any) => String(u.id)));
    const liveEmails = new Set(
      liveUsers
        .map((u: any) => String(u.email ?? "").toLowerCase())
        .filter(Boolean)
    );

    for (const [file, table] of Object.entries(TABLE_MAP)) {
      const rows = await load(file);
      if (!rows.length) continue;
      const cols = schema.get(table);
      if (!cols)
        throw new Error(`Live database has no table ${table} for ${file}.csv`);
      let count = 0;
      for (const row of rows) {
        const record: Record<string, unknown> = {};
        for (const [k, raw] of Object.entries(row)) {
          const col = cols.get(k);
          if (!col) continue; // e.g. flattened workflow custom fields; handled below
          const value = convertCell(raw, col);
          if (value !== undefined) record[k] = value;
        }
        if (table === "users") {
          const email = String(record.email ?? "").toLowerCase();
          if (liveIds.has(String(record.id))) {
            // Same person, already able to sign in here: refresh profile details only.
            const keep = [
              "name",
              "title",
              "phone",
              "accessType",
              "role",
              "isActive",
            ];
            const set = Object.fromEntries(
              Object.entries(record).filter(([k]) => keep.includes(k))
            );
            await conn.query("UPDATE users SET ? WHERE id = ?", [
              set,
              record.id,
            ]);
            count++;
            continue;
          }
          if (email && liveEmails.has(email)) {
            notes.push(
              `User ${record.id} (${record.name}): email ${record.email} already belongs to another account here; imported without email`
            );
            record.email = null;
          }
          record.openId = `local:${randomUUID()}`;
          record.loginMethod = null;
        }
        if (table === "model_imports") {
          // The IFC/GLB file is not in the export; keep the record and journal links, ask for re-upload.
          record.fileKey = "";
          record.status = "failed";
          record.errorMessage =
            "Model file was not included in the data export. Re-upload the IFC to view it.";
        }
        if (table === "drawing_revisions") {
          for (const k of ["fileKey", "url", "previewKey", "previewUrl"])
            if (cols.has(k)) record[k] = null;
        }
        const keys = Object.keys(record);
        if (!keys.length) continue;
        const sql = mysql.format(
          `INSERT INTO ?? (${keys.map(k => mysql.escapeId(k)).join(", ")}) VALUES (?) ON DUPLICATE KEY UPDATE ${keys.map(k => `${mysql.escapeId(k)} = VALUES(${mysql.escapeId(k)})`).join(", ")}`,
          [table, keys.map(k => record[k])] as Parameters<
            typeof mysql.format
          >[1]
        );
        await conn.query(sql);
        count++;
      }
      summary[table] = count;
    }

    // Workflow item custom fields: columns named field.<definitionId>.<key>.
    const [defRows] = await conn.query<any[]>(
      "SELECT id, entityType, `key`, fieldType FROM custom_field_defs"
    );
    const defs = new Map<number, FieldDef>(
      defRows.map((d: any) => [
        Number(d.id),
        {
          id: Number(d.id),
          entityType: d.entityType,
          key: d.key,
          fieldType: d.fieldType,
        },
      ])
    );
    let cfv = 0;
    for (const item of await load("workflow_items")) {
      for (const [k, raw] of Object.entries(item)) {
        const m = /^field\.(\d+)\.(.+)$/.exec(k);
        if (!m) continue;
        const def = defs.get(Number(m[1]));
        if (!def || def.key !== m[2]) {
          if (raw)
            notes.push(
              `Workflow item ${item.id}: no field definition ${m[1]}.${m[2]}; value skipped`
            );
          continue;
        }
        const val = customValue(raw, def);
        if (!val) continue;
        await conn.query(
          "INSERT INTO custom_field_values (defId, entityType, entityId, value, numValue, textValue) VALUES (?, ?, ?, CAST(? AS JSON), ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), numValue = VALUES(numValue), textValue = VALUES(textValue)",
          [
            def.id,
            def.entityType,
            Number(item.id),
            JSON.stringify(val.value),
            val.numValue,
            val.textValue,
          ]
        );
        cfv++;
      }
    }
    summary.custom_field_values = cfv;

    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    await conn.query(
      "INSERT INTO settings (`key`, value) VALUES (?, CAST(? AS JSON))",
      [
        opts.marker,
        JSON.stringify({ importedAt: new Date().toISOString(), summary }),
      ]
    );
    await conn.commit();
    return { skipped: false as const, summary, notes };
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    await conn.end().catch(() => {});
  }
}

async function run(cmd: string, args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", d => (err += d));
    p.on("error", reject);
    p.on("close", code =>
      code === 0
        ? resolve()
        : reject(new Error(`${cmd} exited ${code}: ${err.slice(0, 300)}`))
    );
  });
}

/** Startup hook: download, decrypt and import when IMPORT_EXPORT_KEY is set. Never throws. */
export async function runStartupImport() {
  const objectKey = process.env.IMPORT_EXPORT_KEY?.trim();
  if (!objectKey) return;
  const work = await mkdtemp(path.join(tmpdir(), "sb-import-"));
  try {
    const config = backupConfig();
    if (!config) throw new Error("backup bucket is not configured");
    const archive = path.join(work, "export.sbbk");
    const res = await s3Client(config).send(
      new GetObjectCommand({ Bucket: config.bucket, Key: objectKey })
    );
    await pipeline(
      res.Body as NodeJS.ReadableStream,
      createWriteStream(archive, { mode: 0o600 })
    );
    const sha = createHash("sha256")
      .update(await readFile(archive))
      .digest("hex");
    const marker = `data_import:${sha.slice(0, 40)}`;

    // Decrypt: "SBBK1" | IV(12) | ciphertext | tag(16)
    const size = (await stat(archive)).size;
    const fh = await open(archive, "r");
    const head = Buffer.alloc(17);
    const tag = Buffer.alloc(16);
    await fh.read(head, 0, 17, 0);
    await fh.read(tag, 0, 16, size - 16);
    await fh.close();
    if (head.subarray(0, 5).toString() !== "SBBK1")
      throw new Error("import object is not an SBBK1 archive");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      config.key,
      head.subarray(5)
    );
    decipher.setAuthTag(tag);
    const tarball = path.join(work, "export.tar.gz");
    await pipeline(
      createReadStream(archive, { start: 17, end: size - 17 }),
      decipher,
      createWriteStream(tarball, { mode: 0o600 })
    );
    const dir = path.join(work, "csv");
    await run("mkdir", ["-p", dir]);
    await run("tar", ["-xzf", tarball, "-C", dir]);

    // Cheap pre-checks first, so a redeploy with the variable still set does no work.
    {
      const conn = await mysql.createConnection({
        uri: process.env.DATABASE_URL!,
      });
      try {
        const [done] = await conn.query<any[]>(
          "SELECT 1 FROM settings WHERE `key` = ?",
          [marker]
        );
        if (done.length) {
          console.log(
            `[import] ${objectKey} was already imported (${marker}); nothing to do. Remove IMPORT_EXPORT_KEY.`
          );
          return;
        }
        const [[{ n }]] = await conn.query<any[]>(
          "SELECT COUNT(*) AS n FROM projects"
        );
        if (Number(n) > 0 && process.env.IMPORT_FORCE !== "true")
          throw new Error(
            `Database already has ${n} job(s); refusing to import (set IMPORT_FORCE=true to override)`
          );
      } finally {
        await conn.end().catch(() => {});
      }
    }

    console.log("[import] taking a pre-import backup");
    const backup = await runOffsiteBackup(config, {
      databaseUrl: process.env.DATABASE_URL!,
      dataDir: path.resolve(process.env.LOCAL_DATA_DIR || "local-data"),
      appVersion: "pre-import",
    });
    console.log(`[import] pre-import backup ${backup.objectKey}`);

    const result = await importExportDirectory(process.env.DATABASE_URL!, dir, {
      force: process.env.IMPORT_FORCE === "true",
      marker,
    });
    if (result.skipped)
      console.log(
        `[import] ${objectKey} was already imported (${marker}); nothing to do`
      );
    else {
      console.log(
        `[import] imported ${objectKey}: ${Object.entries(result.summary)
          .map(([t, n]) => `${t}=${n}`)
          .join(" ")}`
      );
      for (const n of result.notes) console.warn(`[import] note: ${n}`);
    }
  } catch (e) {
    console.warn(
      "[import] FAILED (nothing was changed):",
      e instanceof Error ? e.message : e
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// ---------- one-time file re-attachment (drawing PDFs, model files) ----------
/**
 * Startup hook for IMPORT_ATTACH_KEY: an SBBK1 archive whose tar holds manifest.json and files/*.
 * manifest: [{ kind: "drawing", revisionId, fileName, path, sha256 } | { kind: "model", importId, path, sha256 }]
 * Only fills revisions/imports that currently have no file; verifies every SHA-256 first; idempotent.
 */
export async function runStartupAttach() {
  const objectKey = process.env.IMPORT_ATTACH_KEY?.trim();
  if (!objectKey) return;
  const { storagePut } = await import("../storage");
  const { drawingFileMime } = await import("../routers/drawings");
  const { importContentType } = await import("./modelImportUpload");
  const work = await mkdtemp(path.join(tmpdir(), "sb-attach-"));
  try {
    const config = backupConfig();
    if (!config) throw new Error("backup bucket is not configured");
    const archive = path.join(work, "attach.sbbk");
    const res = await s3Client(config).send(
      new GetObjectCommand({ Bucket: config.bucket, Key: objectKey })
    );
    await pipeline(
      res.Body as NodeJS.ReadableStream,
      createWriteStream(archive, { mode: 0o600 })
    );
    const marker = `file_attach:${createHash("sha256")
      .update(await readFile(archive))
      .digest("hex")
      .slice(0, 40)}`;
    const size = (await stat(archive)).size;
    const fh = await open(archive, "r");
    const head = Buffer.alloc(17);
    const tag = Buffer.alloc(16);
    await fh.read(head, 0, 17, 0);
    await fh.read(tag, 0, 16, size - 16);
    await fh.close();
    if (head.subarray(0, 5).toString() !== "SBBK1")
      throw new Error("attach object is not an SBBK1 archive");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      config.key,
      head.subarray(5)
    );
    decipher.setAuthTag(tag);
    const tarball = path.join(work, "attach.tar.gz");
    await pipeline(
      createReadStream(archive, { start: 17, end: size - 17 }),
      decipher,
      createWriteStream(tarball, { mode: 0o600 })
    );
    const dir = path.join(work, "x");
    await run("mkdir", ["-p", dir]);
    await run("tar", ["-xzf", tarball, "-C", dir]);
    const manifest: any[] = JSON.parse(
      await readFile(path.join(dir, "manifest.json"), "utf8")
    );

    const conn = await mysql.createConnection({
      uri: process.env.DATABASE_URL!,
    });
    try {
      const [done] = await conn.query<any[]>(
        "SELECT 1 FROM settings WHERE `key` = ?",
        [marker]
      );
      if (done.length) {
        console.log(
          `[attach] ${objectKey} already applied (${marker}); nothing to do. Remove IMPORT_ATTACH_KEY.`
        );
        return;
      }
      // Verify every file before writing anything.
      const buffers = new Map<string, Buffer>();
      for (const m of manifest) {
        if (
          m.kind === "company_link" ||
          m.kind === "user_delete" ||
          m.kind === "stair_rename" ||
          m.kind === "carry_forward"
        )
          continue;
        const buf = await readFile(path.join(dir, m.path));
        if (createHash("sha256").update(buf).digest("hex") !== m.sha256)
          throw new Error(`checksum mismatch for ${m.path}`);
        buffers.set(m.path, buf);
      }
      let drawings = 0,
        models = 0,
        skipped = 0,
        docs = 0,
        links = 0,
        users = 0,
        renamed = 0,
        carried = 0;
      for (const m of manifest) {
        if (m.kind === "user_delete") {
          // Remove a duplicate account: only when the email matches and nothing references it; else deactivate.
          const [[u]] = await conn.query<any[]>(
            "SELECT id, email FROM users WHERE id = ?",
            [m.userId]
          );
          if (
            !u ||
            Number(m.userId) === 1 ||
            String(u.email ?? "").toLowerCase() !==
              String(m.email).toLowerCase()
          ) {
            skipped++;
            continue;
          }
          const [cols] = await conn.query<any[]>(
            "SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE IN ('int','bigint') AND TABLE_NAME NOT IN ('users','local_credentials') AND COLUMN_NAME REGEXP '(By|userId|UserId|managerId|ownerId|assigneeId|supervisorId|approverId|actorId|personId)$'"
          );
          let refs = 0;
          for (const { t, c } of cols) {
            const [[{ n }]] = await conn.query<any[]>(
              mysql.format("SELECT COUNT(*) AS n FROM ?? WHERE ?? = ?", [
                t,
                c,
                m.userId,
              ])
            );
            refs += Number(n);
          }
          if (refs === 0) {
            await conn.query("DELETE FROM local_credentials WHERE userId = ?", [
              m.userId,
            ]);
            await conn.query("DELETE FROM users WHERE id = ?", [m.userId]);
            console.log(
              `[attach] deleted user ${m.userId} (${m.email}); no references`
            );
          } else {
            await conn.query("UPDATE users SET isActive = 0 WHERE id = ?", [
              m.userId,
            ]);
            console.log(
              `[attach] deactivated user ${m.userId} (${m.email}); ${refs} reference(s) kept it from being deleted`
            );
          }
          users++;
          continue;
        }
        if (m.kind === "carry_forward") {
          // Admin-confirmed job-wide carry-forward with original field dates (see services/carryForward.ts).
          const { carryForwardJob } = await import("./carryForward");
          const r = await carryForwardJob(
            Number(m.projectId),
            Number(m.userId),
            String(m.note)
          );
          console.log(
            `[attach] carry-forward job ${m.projectId}: ${r.piecesCarried} piece(s), ${r.milestonesCarried} milestone(s) carried; ${r.datesCorrected} earlier copy date(s) corrected; ${r.noOriginalDate} without an original date; ${r.notInCatalog.length} record(s) no longer in the catalog left as-is`
          );
          carried += r.piecesCarried;
          continue;
        }
        if (m.kind === "stair_rename") {
          // Update only name/source of one stair-builder flight; keeps every other field and the user's edits.
          await conn.beginTransaction();
          try {
            const [[row]] = await conn.query<any[]>(
              "SELECT data FROM model_jobs WHERE projectId = ? FOR UPDATE",
              [m.projectId]
            );
            const data = row
              ? typeof row.data === "string"
                ? JSON.parse(row.data)
                : row.data
              : null;
            const f = data?.stairs?.find((x: any) => x.id === m.flightId);
            if (!f) {
              await conn.rollback();
              skipped++;
              continue;
            }
            f.name = String(m.name).slice(0, 100);
            if (
              m.sourceAppend &&
              !String(f.source ?? "").includes(m.sourceAppend)
            )
              f.source = (String(f.source ?? "") + " " + m.sourceAppend)
                .trim()
                .slice(0, 1000);
            await conn.query(
              "UPDATE model_jobs SET data = CAST(? AS JSON), version = version + 1, updatedAt = NOW() WHERE projectId = ?",
              [JSON.stringify(data), m.projectId]
            );
            await conn.commit();
            renamed++;
          } catch (e) {
            await conn.rollback().catch(() => {});
            throw e;
          }
          continue;
        }
        if (m.kind === "company_link") {
          // Find the company by name (case-insensitive) or create it, then link it to the job once per role.
          const [found] = await conn.query<any[]>(
            "SELECT id FROM companies WHERE LOWER(name) = LOWER(?) LIMIT 1",
            [m.companyName]
          );
          let companyId = found[0]?.id as number | undefined;
          if (!companyId) {
            const [ins] = await conn.query<any>(
              "INSERT INTO companies (name, type, isActive) VALUES (?, ?, 1)",
              [m.companyName, m.companyType ?? "other"]
            );
            companyId = ins.insertId;
          }
          const [exists] = await conn.query<any[]>(
            "SELECT 1 FROM project_companies WHERE projectId = ? AND companyId = ? AND role = ?",
            [m.projectId, companyId, m.role]
          );
          if (exists.length) {
            skipped++;
            continue;
          }
          await conn.query(
            "INSERT INTO project_companies (projectId, companyId, role) VALUES (?, ?, ?)",
            [m.projectId, companyId, m.role]
          );
          links++;
          continue;
        }
        const buf = buffers.get(m.path)!;
        if (m.kind === "document") {
          const [existing] = await conn.query<any[]>(
            "SELECT id FROM documents WHERE projectId = ? AND name = ? AND (isDeleted = 0 OR isDeleted IS NULL) LIMIT 1",
            [m.projectId, m.name]
          );
          if (existing.length) {
            skipped++;
            continue;
          }
          const [ins] = await conn.query<any>(
            "INSERT INTO documents (projectId, name, category, currentRevision, createdBy) VALUES (?, ?, ?, ?, ?)",
            [
              m.projectId,
              m.name,
              m.category ?? "other",
              m.revision ?? "0",
              m.userId ?? null,
            ]
          );
          const docId = ins.insertId as number;
          const safe = String(m.fileName).replace(/[^\w.-]+/g, "_");
          const put = await storagePut(
            `documents/${m.projectId}/${docId}/${Date.now()}_${safe}`,
            buf,
            m.mimeType
          );
          await conn.query(
            "INSERT INTO document_versions (documentId, revision, fileKey, url, fileName, size, mimeType, notes, uploadedBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
              docId,
              m.revision ?? "0",
              put.key,
              put.url,
              m.fileName,
              buf.length,
              m.mimeType,
              m.notes ?? null,
              m.userId ?? null,
            ]
          );
          docs++;
          continue;
        }
        if (m.kind === "drawing") {
          const [[rev]] = await conn.query<any[]>(
            "SELECT r.id, r.fileKey, s.projectId FROM drawing_revisions r JOIN drawing_sheets s ON s.id = r.sheetId WHERE r.id = ?",
            [m.revisionId]
          );
          if (!rev || rev.fileKey) {
            skipped++;
            continue;
          }
          const safe = String(m.fileName).replace(/[^\w.-]+/g, "_");
          const mimeType = drawingFileMime(buf);
          const put = await storagePut(
            `drawings/${rev.projectId}/${Date.now()}_${safe}`,
            buf,
            mimeType
          );
          const [r] = await conn.query<any>(
            "UPDATE drawing_revisions SET fileKey = ?, url = ?, fileName = ?, size = ?, mimeType = ? WHERE id = ? AND fileKey IS NULL",
            [put.key, put.url, m.fileName, buf.length, mimeType, m.revisionId]
          );
          if (r.affectedRows) drawings++;
          else skipped++;
        } else if (m.kind === "model") {
          const [[imp]] = await conn.query<any[]>(
            "SELECT id, projectId, fileKey, format, sha256 FROM model_imports WHERE id = ?",
            [m.importId]
          );
          if (!imp || imp.fileKey) {
            skipped++;
            continue;
          }
          if (imp.sha256 && imp.sha256 !== m.sha256)
            throw new Error(
              `model ${m.importId}: file does not match the recorded SHA-256`
            );
          const contentType = importContentType(imp.format);
          const put = await storagePut(
            `projects/${imp.projectId}/model-imports/${randomUUID()}.${imp.format}`,
            buf,
            contentType
          );
          const [r] = await conn.query<any>(
            "UPDATE model_imports SET fileKey = ?, status = 'ready', errorMessage = NULL WHERE id = ? AND fileKey = ''",
            [put.key, m.importId]
          );
          if (r.affectedRows) models++;
          else skipped++;
        }
      }
      await conn.query(
        "INSERT INTO settings (`key`, value) VALUES (?, CAST(? AS JSON))",
        [
          marker,
          JSON.stringify({
            at: new Date().toISOString(),
            drawings,
            models,
            docs,
            links,
            users,
            renamed,
            skipped,
          }),
        ]
      );
      console.log(
        `[attach] ${objectKey}: attached ${drawings} drawing file(s), ${models} model file(s), ${docs} document(s), ${links} company link(s), ${users} user change(s), ${renamed} stair flight rename(s), ${carried} piece(s) carried forward; skipped ${skipped} already present`
      );
    } finally {
      await conn.end().catch(() => {});
    }
  } catch (e) {
    console.warn("[attach] FAILED:", e instanceof Error ? e.message : e);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// ---------- one-time stair builder load ----------
/**
 * Startup hook for IMPORT_STAIRS_KEY: an SBBK1 archive whose tar holds stairs.json
 * ({ projectId, flights: StairFlight[] }). Merges into model_jobs.data.stairs for that job:
 * keeps existing flights except empty "New flight" placeholders and same-id flights (replaced),
 * validates the result with the app's schema, bumps the version (open editors get a conflict
 * instead of overwriting). Idempotent via settings marker.
 */
export async function runStartupStairs() {
  const objectKey = process.env.IMPORT_STAIRS_KEY?.trim();
  if (!objectKey) return;
  const { stairFlightsSchema } = await import("../../shared/stairs");
  const work = await mkdtemp(path.join(tmpdir(), "sb-stairs-"));
  try {
    const config = backupConfig();
    if (!config) throw new Error("backup bucket is not configured");
    const archive = path.join(work, "stairs.sbbk");
    const res = await s3Client(config).send(
      new GetObjectCommand({ Bucket: config.bucket, Key: objectKey })
    );
    await pipeline(
      res.Body as NodeJS.ReadableStream,
      createWriteStream(archive, { mode: 0o600 })
    );
    const marker = `stairs_load:${createHash("sha256")
      .update(await readFile(archive))
      .digest("hex")
      .slice(0, 40)}`;
    const size = (await stat(archive)).size;
    const fh = await open(archive, "r");
    const head = Buffer.alloc(17);
    const tag = Buffer.alloc(16);
    await fh.read(head, 0, 17, 0);
    await fh.read(tag, 0, 16, size - 16);
    await fh.close();
    if (head.subarray(0, 5).toString() !== "SBBK1")
      throw new Error("stairs object is not an SBBK1 archive");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      config.key,
      head.subarray(5)
    );
    decipher.setAuthTag(tag);
    const tarball = path.join(work, "stairs.tar.gz");
    await pipeline(
      createReadStream(archive, { start: 17, end: size - 17 }),
      decipher,
      createWriteStream(tarball, { mode: 0o600 })
    );
    const dir = path.join(work, "x");
    await run("mkdir", ["-p", dir]);
    await run("tar", ["-xzf", tarball, "-C", dir]);
    const payload = JSON.parse(
      await readFile(path.join(dir, "stairs.json"), "utf8")
    );
    const projectId = Number(payload.projectId);
    const incoming = stairFlightsSchema.parse(payload.flights);

    const conn = await mysql.createConnection({
      uri: process.env.DATABASE_URL!,
    });
    try {
      const [done] = await conn.query<any[]>(
        "SELECT 1 FROM settings WHERE `key` = ?",
        [marker]
      );
      if (done.length) {
        console.log(
          `[stairs] ${objectKey} already applied (${marker}); nothing to do. Remove IMPORT_STAIRS_KEY.`
        );
        return;
      }
      await conn.beginTransaction();
      const [[row]] = await conn.query<any[]>(
        "SELECT data, version FROM model_jobs WHERE projectId = ? FOR UPDATE",
        [projectId]
      );
      if (!row)
        throw new Error(
          `job ${projectId} has no model settings yet; open its Model tab once first`
        );
      const data =
        typeof row.data === "string" ? JSON.parse(row.data) : row.data;
      const ids = new Set(incoming.map(f => f.id));
      const existing: any[] = Array.isArray(data.stairs) ? data.stairs : [];
      const isPlaceholder = (f: any) =>
        f.name === "New flight" &&
        f.run == null &&
        f.bottom == null &&
        f.top == null &&
        f.risers == null;
      const kept = existing.filter(f => !ids.has(f.id) && !isPlaceholder(f));
      const merged = stairFlightsSchema.parse([...kept, ...incoming]);
      data.stairs = merged;
      await conn.query(
        "UPDATE model_jobs SET data = CAST(? AS JSON), version = version + 1, updatedAt = NOW() WHERE projectId = ?",
        [JSON.stringify(data), projectId]
      );
      await conn.query(
        "INSERT INTO settings (`key`, value) VALUES (?, CAST(? AS JSON))",
        [
          marker,
          JSON.stringify({
            at: new Date().toISOString(),
            projectId,
            added: incoming.length,
            kept: kept.length,
            removedPlaceholders: existing.filter(isPlaceholder).length,
          }),
        ]
      );
      await conn.commit();
      console.log(
        `[stairs] job ${projectId}: loaded ${incoming.length} flight(s); kept ${kept.length} existing; removed ${existing.filter(isPlaceholder).length} empty placeholder(s); version ${Number(row.version) + 1}`
      );
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      await conn.end().catch(() => {});
    }
  } catch (e) {
    console.warn(
      "[stairs] FAILED (nothing was changed):",
      e instanceof Error ? e.message : e
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
