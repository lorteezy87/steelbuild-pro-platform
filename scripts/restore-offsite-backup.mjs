#!/usr/bin/env node
// Restore an off-site backup (.sbbk) created by server/services/offsiteBackup.ts.
//
//   List backups:   node scripts/restore-offsite-backup.mjs --list
//   Restore latest: node scripts/restore-offsite-backup.mjs --latest --database-url mysql://... --data-dir /data
//   Restore one:    node scripts/restore-offsite-backup.mjs --key steelbuild/backup-....sbbk --database-url ... --data-dir ...
//   From a file:    node scripts/restore-offsite-backup.mjs --file ./backup.sbbk --database-url ... --data-dir ...
//   Verify only:    add --verify-only (decrypts, extracts and checks the manifest; writes nothing)
//
// Requires BACKUP_ENCRYPTION_KEY. --list/--latest/--key also require BACKUP_S3_ENDPOINT,
// BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY.
// Refuses a non-empty target database or data directory unless --replace is given.
import { createDecipheriv, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import {
  cp,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import mysql from "mysql2/promise";
import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";

const SEPARATOR = "\n/*--sbbk-statement--*/\n";
const MAGIC = Buffer.from("SBBK1");
const PREFIX = "steelbuild/";

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const fail = message => {
  console.error(`restore: ${message}`);
  process.exit(1);
};

const env = process.env;
function client() {
  for (const n of [
    "BACKUP_S3_ENDPOINT",
    "BACKUP_S3_BUCKET",
    "BACKUP_S3_ACCESS_KEY_ID",
    "BACKUP_S3_SECRET_ACCESS_KEY",
  ])
    if (!env[n]) fail(`${n} is required`);
  return new S3Client({
    region: "auto",
    endpoint: env.BACKUP_S3_ENDPOINT,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID,
      secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY,
    },
  });
}

async function listBackups(s3) {
  const out = [];
  let token;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: env.BACKUP_S3_BUCKET,
        Prefix: PREFIX,
        ContinuationToken: token,
      })
    );
    out.push(...(page.Contents ?? []).filter(o => o.Key?.endsWith(".sbbk")));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out.sort((a, b) => (a.Key < b.Key ? 1 : -1));
}

async function decryptTo(encryptedFile, outFile, key) {
  const size = (await stat(encryptedFile)).size;
  if (size < MAGIC.length + 12 + 16)
    fail("archive is too small to be a backup");
  const fh = await open(encryptedFile, "r");
  const head = Buffer.alloc(MAGIC.length + 12);
  const tag = Buffer.alloc(16);
  await fh.read(head, 0, head.length, 0);
  await fh.read(tag, 0, 16, size - 16);
  await fh.close();
  if (!head.subarray(0, MAGIC.length).equals(MAGIC))
    fail("not an SBBK1 backup archive");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    head.subarray(MAGIC.length)
  );
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      createReadStream(encryptedFile, { start: head.length, end: size - 17 }),
      decipher,
      createWriteStream(outFile, { mode: 0o600 })
    );
  } catch {
    fail(
      "decryption failed: wrong BACKUP_ENCRYPTION_KEY or the archive was modified/corrupted"
    );
  }
}

function run(cmd, cmdArgs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, cmdArgs, { stdio: ["ignore", "inherit", "pipe"] });
    let err = "";
    p.stderr.on("data", d => (err += d));
    p.on("error", reject);
    p.on("close", code =>
      code === 0
        ? resolve()
        : reject(new Error(`${cmd} exited ${code}: ${err.slice(0, 500)}`))
    );
  });
}

async function* statements(file) {
  let buffer = "";
  for await (const chunk of createReadStream(file, {
    encoding: "utf8",
    highWaterMark: 1 << 20,
  })) {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf(SEPARATOR)) >= 0) {
      const s = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + SEPARATOR.length);
      if (s) yield s;
    }
  }
  if (buffer.trim()) yield buffer.trim();
}

const isEmptyDir = async dir =>
  (await readdir(dir).catch(() => [])).length === 0;

async function main() {
  if (flag("--list")) {
    const items = await listBackups(client());
    if (!items.length) console.log("No backups found.");
    for (const o of items)
      console.log(
        `${o.Key}\t${(o.Size / 1048576).toFixed(1)} MB\t${o.LastModified?.toISOString()}`
      );
    return;
  }
  const key = Buffer.from(env.BACKUP_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32)
    fail("BACKUP_ENCRYPTION_KEY (32 bytes, base64) is required");
  const verifyOnly = flag("--verify-only");
  const databaseUrl = value("--database-url");
  const dataDir = value("--data-dir") && path.resolve(value("--data-dir"));
  if (!verifyOnly && (!databaseUrl || !dataDir))
    fail("--database-url and --data-dir are required (or use --verify-only)");

  const work = await mkdtemp(path.join(tmpdir(), "sbbk-restore-"));
  try {
    let encrypted = value("--file") && path.resolve(value("--file"));
    if (!encrypted) {
      const s3 = client();
      let objectKey = value("--key");
      if (flag("--latest")) objectKey = (await listBackups(s3))[0]?.Key;
      if (!objectKey)
        fail("choose --latest, --key <object key> or --file <path>");
      console.log(`Downloading ${objectKey}`);
      const res = await s3.send(
        new GetObjectCommand({ Bucket: env.BACKUP_S3_BUCKET, Key: objectKey })
      );
      encrypted = path.join(work, "backup.sbbk");
      await pipeline(res.Body, createWriteStream(encrypted, { mode: 0o600 }));
    }
    const tarball = path.join(work, "backup.tar.gz");
    await decryptTo(encrypted, tarball, key);
    const extracted = path.join(work, "x");
    await run("mkdir", ["-p", extracted]);
    await run("tar", ["-xzf", tarball, "-C", extracted]);

    const manifest = JSON.parse(
      await readFile(path.join(extracted, "manifest.json"), "utf8")
    );
    const sqlFile = path.join(extracted, "database.sql");
    const sha = createHash("sha256")
      .update(await readFile(sqlFile))
      .digest("hex");
    if (sha !== manifest.database.sha256)
      fail("database.sql checksum does not match the manifest");
    const tables = Object.keys(manifest.database.rowCounts);
    const rows = Object.values(manifest.database.rowCounts).reduce(
      (a, b) => a + b,
      0
    );
    console.log(
      `Backup ${manifest.createdAt}: ${tables.length} tables, ${rows} rows, ${manifest.data.files} files (${(manifest.data.bytes / 1048576).toFixed(1)} MB). Checksum OK.`
    );
    if (verifyOnly) return;

    const replace = flag("--replace");
    const conn = await mysql.createConnection({
      uri: databaseUrl,
      multipleStatements: false,
    });
    try {
      const [existing] = await conn.query(
        "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
      );
      if (existing[0].n > 0 && !replace)
        fail(
          `target database already has ${existing[0].n} tables; use an empty database or pass --replace`
        );
      if (!replace && !(await isEmptyDir(dataDir)))
        fail(
          `data directory ${dataDir} is not empty; use an empty directory or pass --replace`
        );
      if (replace) {
        const [all] = await conn.query(
          "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
        );
        await conn.query("SET FOREIGN_KEY_CHECKS = 0");
        for (const { name } of all)
          if (!tables.includes(name))
            await conn.query(mysql.format("DROP TABLE ??", [name]));
      }
      let n = 0;
      for await (const s of statements(sqlFile)) {
        await conn.query(s);
        n++;
      }
      for (const [table, expected] of Object.entries(
        manifest.database.rowCounts
      )) {
        const [[{ c }]] = await conn.query(
          mysql.format("SELECT COUNT(*) AS c FROM ??", [table])
        );
        if (Number(c) !== expected)
          fail(
            `row count mismatch in ${table}: expected ${expected}, restored ${c}`
          );
      }
      console.log(
        `Database restored: ${n} statements; row counts match for all ${tables.length} tables.`
      );
    } finally {
      await conn.end().catch(() => {});
    }
    if (replace) await rm(dataDir, { recursive: true, force: true });
    await cp(path.join(extracted, "data"), dataDir, {
      recursive: true,
      force: true,
    });
    console.log(
      `Files restored to ${dataDir}. Restart the app so it reloads the session secret.`
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

main().catch(e => fail(e instanceof Error ? e.message : String(e)));
