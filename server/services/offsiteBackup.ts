/**
 * Off-site backup for self-hosted (single-company) deployments.
 *
 * Produces one encrypted archive containing a consistent logical MySQL dump and
 * the full LOCAL_DATA_DIR (uploads, session secret), then uploads it to an
 * S3-compatible bucket (Cloudflare R2). Restore with scripts/restore-offsite-backup.mjs.
 *
 * Archive format (".sbbk"): "SBBK1" magic | 12-byte IV | AES-256-GCM ciphertext of a
 * gzip tar | 16-byte GCM tag. Tar contents: database.sql, manifest.json, data/**.
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import mysql from "mysql2/promise";
import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type _Object,
} from "@aws-sdk/client-s3";

export const STATEMENT_SEPARATOR = "\n/*--sbbk-statement--*/\n";
const MAGIC = Buffer.from("SBBK1");
const PREFIX = "steelbuild/";

export type BackupConfig = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  key: Buffer;
  intervalDays: number;
  keep: number;
};

/** Returns config when every required variable is present; null otherwise. Throws on malformed values. */
export function backupConfig(env = process.env): BackupConfig | null {
  const need = [
    "BACKUP_S3_ENDPOINT",
    "BACKUP_S3_BUCKET",
    "BACKUP_S3_ACCESS_KEY_ID",
    "BACKUP_S3_SECRET_ACCESS_KEY",
    "BACKUP_ENCRYPTION_KEY",
  ];
  if (need.every(n => !env[n])) return null;
  const missing = need.filter(n => !env[n]);
  if (missing.length)
    throw new Error(
      `Off-site backup is partially configured; missing ${missing.join(", ")}`
    );
  const key = Buffer.from(env.BACKUP_ENCRYPTION_KEY!, "base64");
  if (key.length !== 32)
    throw new Error("BACKUP_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  const endpoint = new URL(env.BACKUP_S3_ENDPOINT!);
  if (
    endpoint.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(endpoint.hostname)
  )
    throw new Error("BACKUP_S3_ENDPOINT must use https");
  const intervalDays = Number(env.BACKUP_INTERVAL_DAYS ?? 7);
  const keep = Number(env.BACKUP_KEEP ?? 8);
  if (!(intervalDays > 0) || !(Number.isInteger(keep) && keep >= 1))
    throw new Error(
      "BACKUP_INTERVAL_DAYS must be > 0 and BACKUP_KEEP an integer >= 1"
    );
  return {
    endpoint: endpoint.origin,
    bucket: env.BACKUP_S3_BUCKET!,
    accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID!,
    secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY!,
    key,
    intervalDays,
    keep,
  };
}

export function s3Client(c: BackupConfig) {
  return new S3Client({
    region: "auto",
    endpoint: c.endpoint,
    forcePathStyle: true,
    // R2 and other S3-compatible stores: send plain bodies, not aws-chunked checksum framing.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: c.accessKeyId,
      secretAccessKey: c.secretAccessKey,
    },
  });
}

/** Consistent logical dump of every base table, one statement per separator. */
export async function dumpDatabase(databaseUrl: string, outFile: string) {
  const conn = await mysql.createConnection({
    uri: databaseUrl,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    // Keep JSON as its exact stored text instead of parsing into objects.
    typeCast: (field, next) =>
      field.type === "JSON" ? field.string("utf8") : next(),
  });
  const out = createWriteStream(outFile, { mode: 0o600 });
  const hash = createHash("sha256");
  const write = (s: string) =>
    new Promise<void>((resolve, reject) => {
      hash.update(s);
      out.write(s, e => (e ? reject(e) : resolve()));
    });
  const rowCounts: Record<string, number> = {};
  try {
    await conn.query("SET SESSION time_zone = '+00:00'");
    await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const [tables] = await conn.query<any[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME"
    );
    for (const s of [
      "SET NAMES utf8mb4",
      "SET time_zone = '+00:00'",
      "SET FOREIGN_KEY_CHECKS = 0",
      "SET UNIQUE_CHECKS = 0",
      "SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'",
    ])
      await write(s + ";" + STATEMENT_SEPARATOR);
    for (const { name } of tables) {
      const [[create]] = await conn.query<any[]>("SHOW CREATE TABLE ??", [
        name,
      ]);
      await write(
        mysql.format("DROP TABLE IF EXISTS ??", [name]) +
          ";" +
          STATEMENT_SEPARATOR
      );
      await write(create["Create Table"] + ";" + STATEMENT_SEPARATOR);
      const [pkRows] = await conn.query<any[]>(
        "SELECT COLUMN_NAME AS col FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION",
        [name]
      );
      if (!pkRows.length)
        throw new Error(
          `Table ${name} has no primary key; refusing an unstable paged dump`
        );
      const orderBy = pkRows.map((r: any) => mysql.escapeId(r.col)).join(", ");
      let count = 0;
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        // Primary-key order keeps pages stable inside the snapshot.
        const [rows] = await conn.query<any[]>({
          sql: `SELECT * FROM ?? ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
          values: [name, pageSize, offset],
          rowsAsArray: true,
        });
        if (!rows.length) break;
        await write(
          mysql.format("INSERT INTO ?? VALUES ?", [name, rows]) +
            ";" +
            STATEMENT_SEPARATOR
        );
        count += rows.length;
        if (rows.length < pageSize) break;
      }
      rowCounts[name] = count;
    }
    await write("SET FOREIGN_KEY_CHECKS = 1;" + STATEMENT_SEPARATOR);
    await conn.query("COMMIT");
  } finally {
    await conn.end().catch(() => {});
    await new Promise<void>(resolve => out.end(resolve));
  }
  return { sha256: hash.digest("hex"), rowCounts };
}

async function directorySummary(root: string) {
  let files = 0;
  let bytes = 0;
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(
      () => []
    )) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(p);
      else if (entry.isFile()) {
        files++;
        bytes += (await stat(p)).size;
      }
    }
  };
  await walk(root);
  return { files, bytes };
}

function encryptor(key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  let headerSent = false;
  return new Transform({
    transform(chunk, _enc, cb) {
      const parts = [cipher.update(chunk)];
      if (!headerSent) {
        parts.unshift(MAGIC, iv);
        headerSent = true;
      }
      cb(null, Buffer.concat(parts));
    },
    flush(cb) {
      const tail = [cipher.final(), cipher.getAuthTag()];
      if (!headerSent) tail.unshift(MAGIC, iv);
      cb(null, Buffer.concat(tail));
    },
  });
}

/**
 * What the archive's data folder holds. Absent: a self-hosted site's whole data directory (uploads
 * under data/uploads). "company": one shared-hosting company's private files, directly under data/.
 * "control": the shared server's company registry and its key.
 */
export type ArchiveKind = "company" | "control";

/** Builds the encrypted archive locally. Caller removes `workDir`. */
export async function createArchive(opts: {
  databaseUrl: string;
  dataDir: string;
  key: Buffer;
  workDir: string;
  appVersion?: string;
  kind?: ArchiveKind;
}) {
  const staging = path.join(opts.workDir, "staging");
  await rm(staging, { recursive: true, force: true });
  await import("node:fs/promises").then(fs =>
    fs.mkdir(staging, { recursive: true })
  );
  const createdAt = new Date().toISOString();
  const db = await dumpDatabase(
    opts.databaseUrl,
    path.join(staging, "database.sql")
  );
  const data = await directorySummary(opts.dataDir);
  const manifest = {
    format: "SBBK1",
    createdAt,
    appVersion: opts.appVersion ?? null,
    ...(opts.kind ? { kind: opts.kind } : {}),
    database: db,
    data,
  };
  await writeFile(
    path.join(staging, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    { mode: 0o600 }
  );
  const archive = path.join(
    opts.workDir,
    `backup-${createdAt.replace(/[:.]/g, "-")}.sbbk`
  );
  const tar = spawn(
    "tar",
    [
      "-cz",
      "-C",
      staging,
      "database.sql",
      "manifest.json",
      "-C",
      opts.dataDir,
      "--transform",
      "s,^\\./,data/,",
      ".",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  let tarErr = "";
  tar.stderr.on("data", d => (tarErr += d));
  const tarDone = new Promise<void>((resolve, reject) => {
    tar.on("error", reject);
    tar.on("close", code =>
      code === 0
        ? resolve()
        : reject(new Error(`tar exited ${code}: ${tarErr.slice(0, 500)}`))
    );
  });
  await Promise.all([
    pipeline(
      tar.stdout,
      encryptor(opts.key),
      createWriteStream(archive, { mode: 0o600 })
    ),
    tarDone,
  ]);
  return { archive, manifest, bytes: (await stat(archive)).size };
}

export async function listBackups(
  client: S3Client,
  bucket: string,
  prefix: string = PREFIX
) {
  // Only archives directly under the prefix: one site's listing never includes another's.
  const isBackupObject = (o: _Object) =>
    !!o.Key?.startsWith(prefix) &&
    o.Key.endsWith(".sbbk") &&
    !o.Key.slice(prefix.length).includes("/");
  const objects: _Object[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: token,
      })
    );
    objects.push(...(page.Contents ?? []).filter(isBackupObject));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  // Keys embed an ISO timestamp, so lexical order is chronological.
  return objects.sort((a, b) => (a.Key! < b.Key! ? 1 : -1));
}

/** Creates, uploads and prunes one backup. Returns the uploaded object key. */
export async function runOffsiteBackup(
  c: BackupConfig,
  opts: {
    databaseUrl: string;
    dataDir: string;
    appVersion?: string;
    /** Where this site's archives live in the bucket. Pruning never looks outside it. */
    prefix?: string;
    kind?: ArchiveKind;
  }
) {
  const prefix = opts.prefix ?? PREFIX;
  const workDir = await mkdtemp(path.join(tmpdir(), "sbbk-"));
  try {
    const { archive, manifest, bytes } = await createArchive({
      databaseUrl: opts.databaseUrl,
      dataDir: opts.dataDir,
      appVersion: opts.appVersion,
      kind: opts.kind,
      key: c.key,
      workDir,
    });
    const client = s3Client(c);
    const objectKey = prefix + path.basename(archive);
    await client.send(
      new PutObjectCommand({
        Bucket: c.bucket,
        Key: objectKey,
        Body: createReadStream(archive),
        ContentLength: bytes,
        ContentType: "application/octet-stream",
        Metadata: {
          format: "sbbk1",
          tables: String(Object.keys(manifest.database.rowCounts).length),
          files: String(manifest.data.files),
        },
      })
    );
    const existing = await listBackups(client, c.bucket, prefix);
    if (!existing.some(o => o.Key === objectKey))
      throw new Error("Uploaded backup is not visible in the bucket listing");
    for (const old of existing.slice(c.keep))
      await client.send(
        new DeleteObjectCommand({ Bucket: c.bucket, Key: old.Key! })
      );
    return {
      objectKey,
      bytes,
      manifest,
      pruned: Math.max(0, existing.length - c.keep),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

let timer: NodeJS.Timeout | null = null;
let inFlight = false;

export type BackupHealth = "off" | "pending" | "ok" | "stale" | "failed";
type BackupState = {
  configured: boolean;
  intervalDays: number;
  checkedAt: number | null;
  newestAt: number | null;
  lastError: string | null;
};
const state: BackupState = {
  configured: false,
  intervalDays: 0,
  checkedAt: null,
  newestAt: null,
  lastError: null,
};
const DAY = 86_400_000;

/**
 * Pure health rule, shown on /api/ready so an outside monitor can alert on it.
 * "failed": the last hourly check threw. "stale": the newest backup is more than a day past due.
 */
export function backupHealth(s: BackupState, now = Date.now()): BackupHealth {
  if (!s.configured) return "off";
  if (s.lastError) return "failed";
  if (s.checkedAt === null) return "pending";
  if (s.newestAt === null || now - s.newestAt > (s.intervalDays + 1) * DAY)
    return "stale";
  return "ok";
}
export const backupStatus = (now = Date.now()) => ({
  health: backupHealth(state, now),
  newestAt: state.newestAt,
  lastError: state.lastError,
});

/** Hourly check; runs a backup when the newest one in the bucket is older than the interval. */
export function startOffsiteBackups(
  hooks: { onFailure?: (message: string) => unknown } = {}
) {
  if (timer) return;
  let c: BackupConfig | null;
  try {
    c = backupConfig();
  } catch (e) {
    console.warn("[backup] disabled:", e instanceof Error ? e.message : e);
    return;
  }
  if (!c || !process.env.DATABASE_URL) {
    console.warn(
      "[backup] off-site backup not configured (BACKUP_S3_* / BACKUP_ENCRYPTION_KEY)"
    );
    return;
  }
  const config = c;
  state.configured = true;
  state.intervalDays = config.intervalDays;
  const dataDir = path.resolve(process.env.LOCAL_DATA_DIR || "local-data");
  const check = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const [newest] = await listBackups(s3Client(config), config.bucket);
      state.newestAt = newest?.LastModified
        ? newest.LastModified.getTime()
        : null;
      const age = newest?.LastModified
        ? Date.now() - newest.LastModified.getTime()
        : Infinity;
      if (age < config.intervalDays * 86_400_000) {
        state.checkedAt = Date.now();
        state.lastError = null;
        return;
      }
      const started = Date.now();
      const r = await runOffsiteBackup(config, {
        databaseUrl: process.env.DATABASE_URL!,
        dataDir,
        appVersion: process.env.RAILWAY_DEPLOYMENT_ID,
      });
      console.log(
        `[backup] uploaded ${r.objectKey} (${(r.bytes / 1_048_576).toFixed(1)} MB, ${Object.keys(r.manifest.database.rowCounts).length} tables, ${r.manifest.data.files} files) in ${Math.round((Date.now() - started) / 1000)}s; pruned ${r.pruned}`
      );
      state.newestAt = Date.now();
      state.checkedAt = Date.now();
      state.lastError = null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn("[backup] FAILED:", message);
      state.checkedAt = Date.now();
      state.lastError = message.slice(0, 300);
      // Tell an administrator; a failed alert must never mask the backup error or stop the next hourly attempt.
      await Promise.resolve(hooks.onFailure?.(state.lastError)).catch(error =>
        console.warn(
          "[backup] could not record the failure alert:",
          error instanceof Error ? error.message : error
        )
      );
    } finally {
      inFlight = false;
    }
  };
  setTimeout(check, 120_000).unref();
  timer = setInterval(check, 3_600_000);
  timer.unref();
  console.log(
    `[backup] off-site backup enabled: every ${config.intervalDays} day(s), keeping ${config.keep}`
  );
}
