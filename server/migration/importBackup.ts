import { spawn } from "node:child_process";
import { createDecipheriv, createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import {
  chown,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import mysql from "mysql2/promise";
import { isPlanKey, type PlanKey } from "../../shared/plans";
import {
  controlPool,
  getCompanyAccount,
  insertCompany,
  readCompanyConfig,
  removeUnservedCompany,
  updateCompanyBilling,
} from "../control/store";
import { signupSettings } from "../platform/signup";
import {
  createCompanyDatabase,
  databaseNameFor,
  dropCompanyDatabase,
  migrateCompanyDatabase,
  newSecret,
} from "../provisioning";
import {
  backupConfig,
  listBackups,
  s3Client,
  STATEMENT_SEPARATOR,
} from "../services/offsiteBackup";
import { companyPrefix } from "../services/sharedBackup";
import { diskless } from "../diskless";
import {
  copyDiskToStore,
  fileStore,
  type CopyResult,
  type FileStore,
} from "../fileStore";

/**
 * Brings a single-company (self-hosted) site into shared hosting from one of its own off-site
 * backups. The source site is never contacted: the archive already holds a consistent database
 * dump and every uploaded file.
 *
 * Two modes:
 *  - new company: creates the schema, account and control record, then restores into them.
 *  - replace: restores over an existing company that has no jobs yet, keeping its hostnames,
 *    billing state and accepted agreements.
 *
 * Password logins do not carry over. One named administrator is linked to an identity the sign-in
 * provider has already proven on this server; everyone else who needs to sign in is invited again.
 * Nothing here prints a database URL, a key or a password.
 */

const MAGIC = Buffer.from("SBBK1");

export type Manifest = {
  format: string;
  createdAt: string;
  /** "company": a shared-hosting company's own backup. Absent: a self-hosted site. */
  kind?: string;
  database: { sha256: string; rowCounts: Record<string, number> };
  data: { files: number; bytes: number };
};

export type ImportOptions = {
  companyId: string;
  /** Display name for a new company. Ignored in replace mode. */
  name?: string;
  /** Plan for a new company. A rehearsal copy should stay on `internal` so it is never billed. */
  plan?: PlanKey;
  adminEmail: string;
  /** Company on this server whose member with `adminEmail` supplies the proven sign-in identity. */
  adminFrom?: string;
  /** Object storage to place files in. Left out: the server's configured storage, if any. null: disk only. */
  store?: FileStore | null;
  replace?: boolean;
  /** `latestOf`: the newest backup this server took of that company. */
  source:
    | { file: string }
    | { key: string }
    | { latest: true }
    | { latestOf: string };
  /** Replace a company even though it holds jobs. Only for restoring a company from its own backup. */
  discardCurrentWork?: boolean;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
};

export type ImportReport = {
  companyId: string;
  mode: "created" | "replaced";
  backupCreatedAt: string;
  tables: number;
  rows: number;
  files: { copied: number; bytes: number; skipped: string[] };
  /** Where the restored files ended up. "bucket" means object storage holds them all. */
  filesIn: "disk" | "bucket";
  /** Present only when the files went to the bucket. */
  bucket?: Pick<CopyResult, "copied" | "present"> & { conflicts: number };
  admin: { userId: number; email: string };
  /** Active people who could sign in on the old site and now need a new invitation. */
  needInvitation: string[];
  counts: Record<string, number>;
};

function run(cmd: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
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

async function decryptTo(encrypted: string, outFile: string, key: Buffer) {
  const size = (await stat(encrypted)).size;
  if (size < MAGIC.length + 12 + 16)
    throw new Error("The archive is too small to be a backup");
  const fh = await open(encrypted, "r");
  const head = Buffer.alloc(MAGIC.length + 12);
  const tag = Buffer.alloc(16);
  try {
    await fh.read(head, 0, head.length, 0);
    await fh.read(tag, 0, 16, size - 16);
  } finally {
    await fh.close();
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC))
    throw new Error("Not a SteelBuild Pro backup archive");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    head.subarray(MAGIC.length)
  );
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      createReadStream(encrypted, { start: head.length, end: size - 17 }),
      decipher,
      createWriteStream(outFile, { mode: 0o600 })
    );
  } catch {
    throw new Error(
      "The backup could not be decrypted: wrong BACKUP_ENCRYPTION_KEY, or the archive was changed"
    );
  }
}

/** Downloads (when asked), decrypts, unpacks and checks one archive inside `work`. */
export async function openArchive(
  source: ImportOptions["source"],
  work: string,
  env: NodeJS.ProcessEnv = process.env
) {
  const key = Buffer.from(env.BACKUP_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32)
    throw new Error("BACKUP_ENCRYPTION_KEY (32 bytes, base64) is required");
  let encrypted: string;
  let label: string;
  if ("file" in source) {
    encrypted = path.resolve(source.file);
    label = path.basename(encrypted);
  } else {
    const config = backupConfig(env);
    if (!config)
      throw new Error(
        "The BACKUP_S3_* settings of the source site are required to download its backup"
      );
    const client = s3Client(config);
    const objectKey =
      "key" in source
        ? source.key
        : "latestOf" in source
          ? (
              await listBackups(
                client,
                config.bucket,
                companyPrefix(source.latestOf)
              )
            )[0]?.Key
          : (await listBackups(client, config.bucket))[0]?.Key;
    if (!objectKey) throw new Error("No backup was found in the bucket");
    const res = await client.send(
      new GetObjectCommand({ Bucket: config.bucket, Key: objectKey })
    );
    encrypted = path.join(work, "backup.sbbk");
    await pipeline(
      res.Body as Readable,
      createWriteStream(encrypted, { mode: 0o600 })
    );
    label = objectKey;
  }
  const tarball = path.join(work, "backup.tar.gz");
  await decryptTo(encrypted, tarball, key);
  const extracted = path.join(work, "x");
  await mkdir(extracted, { recursive: true });
  await run("tar", ["-xzf", tarball, "-C", extracted]);
  await rm(tarball, { force: true });
  const manifest = JSON.parse(
    await readFile(path.join(extracted, "manifest.json"), "utf8")
  ) as Manifest;
  const sqlFile = path.join(extracted, "database.sql");
  const hash = createHash("sha256");
  await pipeline(createReadStream(sqlFile), hash);
  if (hash.digest("hex") !== manifest.database?.sha256)
    throw new Error("The database dump does not match the backup's checksum");
  return {
    label,
    manifest,
    sqlFile,
    // A self-hosted site keeps uploads in a subfolder of its data directory; a company archive is only its files.
    uploads:
      manifest.kind === "company"
        ? path.join(extracted, "data")
        : path.join(extracted, "data", "uploads"),
  };
}

async function* statements(file: string) {
  let buffer = "";
  for await (const chunk of createReadStream(file, {
    encoding: "utf8",
    highWaterMark: 1 << 20,
  })) {
    buffer += chunk;
    let i: number;
    while ((i = buffer.indexOf(STATEMENT_SEPARATOR)) >= 0) {
      const s = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + STATEMENT_SEPARATOR.length);
      if (s) yield s;
    }
  }
  if (buffer.trim()) yield buffer.trim();
}

const baseTables = async (conn: mysql.Connection) =>
  (
    await conn.query<mysql.RowDataPacket[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
    )
  )[0].map(r => String(r.name));

/** Restores the dump into an empty schema and proves every table's row count. */
export async function restoreDatabase(
  databaseUrl: string,
  sqlFile: string,
  manifest: Manifest
) {
  const conn = await mysql.createConnection({ uri: databaseUrl });
  try {
    if ((await baseTables(conn)).length)
      throw new Error("The target database is not empty");
    for await (const s of statements(sqlFile)) await conn.query(s);
    for (const [table, expected] of Object.entries(
      manifest.database.rowCounts
    )) {
      const [rows] = await conn.query<mysql.RowDataPacket[]>(
        mysql.format("SELECT COUNT(*) AS c FROM ??", [table])
      );
      if (Number(rows[0].c) !== expected)
        throw new Error(
          `Row count mismatch in ${table}: expected ${expected}, restored ${rows[0].c}`
        );
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

async function dropAllTables(databaseUrl: string) {
  const conn = await mysql.createConnection({ uri: databaseUrl });
  try {
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const name of await baseTables(conn))
      await conn.query(mysql.format("DROP TABLE ??", [name]));
  } finally {
    await conn.end().catch(() => undefined);
  }
}

/** The same key rule shared hosting enforces when it serves a file. */
const servableKey = (key: string) =>
  !!key &&
  !/[\\:%\x00-\x1f]/.test(key) &&
  !key.split("/").some(p => !p || p === "." || p === ".." || /[. ]$/.test(p));

/**
 * Copies every uploaded file to the company's private root under its original key, so database
 * references stay valid. Never overwrites. Links and keys shared hosting would refuse are skipped
 * and reported, not renamed.
 */
export async function copyUploads(source: string, storageRoot: string) {
  const result = { copied: 0, bytes: 0, skipped: [] as string[] };
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(
      () => []
    )) {
      const key = prefix ? `${prefix}/${entry.name}` : entry.name;
      const from = path.join(dir, entry.name);
      if (entry.isSymbolicLink() || !servableKey(key)) {
        result.skipped.push(key);
      } else if (entry.isDirectory()) {
        await mkdir(path.join(storageRoot, key), {
          recursive: true,
          mode: 0o700,
        });
        await walk(from, key);
      } else if (entry.isFile()) {
        const to = path.join(storageRoot, key);
        await copyFile(from, to, constants.COPYFILE_EXCL);
        const [a, b] = await Promise.all([stat(from), stat(to)]);
        if (a.size !== b.size)
          throw new Error(`File copy was incomplete: ${key}`);
        result.copied++;
        result.bytes += a.size;
      } else result.skipped.push(key);
    }
  };
  await mkdir(storageRoot, { recursive: true, mode: 0o700 });
  await walk(source, "");
  return result;
}

/**
 * On a server that keeps files in object storage, restored files have to go there too: the app reads
 * the bucket, and a no-disk server loses its local folder at the next deploy. Uploads everything under
 * the restored folder, refuses to finish if the bucket cannot hold a file, and on a no-disk server
 * removes the local copy once the bucket has it.
 */
export async function placeRestoredFiles(
  store: FileStore,
  companyId: string,
  storageRoot: string,
  options: { diskless: boolean; log?: (line: string) => void }
) {
  const log = options.log ?? (() => undefined);
  const result = await copyDiskToStore(store, companyId, storageRoot, log);
  if (result.skipped.length)
    throw new Error(
      `${result.skipped.length} restored file(s) have names object storage cannot hold, starting with ${result.skipped[0]}`
    );
  log(
    `Files in object storage: ${result.copied} uploaded, ${result.present} already there${result.conflicts.length ? `, ${result.conflicts.length} left as they were because the stored copy has a different size` : ""}.`
  );
  if (options.diskless) {
    await rm(storageRoot, { recursive: true, force: true });
    await mkdir(storageRoot, { recursive: true, mode: 0o700 });
    log("Local copy of the files removed: this server keeps none on disk.");
  }
  return result;
}

/**
 * An operator shell in the container runs as root while the server runs as an unprivileged user.
 * Hand the restored files to whoever owns the data folder, or the server could not read them.
 */
async function matchOwner(target: string, reference: string) {
  if (typeof process.getuid !== "function" || process.getuid() !== 0) return;
  const owner = await stat(reference).catch(() => null);
  if (!owner || owner.uid === 0) return;
  const walk = async (p: string): Promise<void> => {
    await chown(p, owner.uid, owner.gid);
    for (const entry of await readdir(p, { withFileTypes: true }).catch(
      () => []
    ))
      if (entry.isDirectory()) await walk(path.join(p, entry.name));
      else if (entry.isFile())
        await chown(path.join(p, entry.name), owner.uid, owner.gid);
  };
  await walk(target);
}

const isEmptyDir = async (dir: string) =>
  (await readdir(dir).catch(() => [])).length === 0;

async function provenIdentity(databaseUrl: string, email: string) {
  const conn = await mysql.createConnection({ uri: databaseUrl });
  try {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT openId FROM users WHERE LOWER(email) = ? AND role = 'admin' AND isActive = 1 AND loginMethod = 'oidc'",
      [email]
    );
    const ids = rows
      .map(r => String(r.openId))
      .filter(id => !/^(local:|desktop:|cron_)/.test(id));
    return ids.length === 1 ? ids[0] : null;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

async function tableCount(conn: mysql.Connection, table: string) {
  try {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      mysql.format("SELECT COUNT(*) AS c FROM ??", [table])
    );
    return Number(rows[0].c);
  } catch {
    return -1;
  }
}

/** Points the restored administrator at the proven identity and lists who must be invited again. */
async function linkAdministrator(
  databaseUrl: string,
  companyId: string,
  email: string,
  openId: string | null
) {
  const conn = await mysql.createConnection({ uri: databaseUrl });
  try {
    const [admins] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT id, openId FROM users WHERE LOWER(email) = ? AND role = 'admin' AND isActive = 1",
      [email]
    );
    if (admins.length !== 1)
      throw new Error(
        admins.length
          ? "More than one active administrator in the backup has that email address"
          : "No active administrator in the backup has that email address"
      );
    const userId = Number(admins[0].id);
    await conn.beginTransaction();
    if (openId)
      await conn.query(
        "UPDATE users SET openId = ?, loginMethod = 'oidc' WHERE id = ?",
        [openId, userId]
      );
    if (openId)
      await conn.query(
        `INSERT INTO tenant_membership_audit
        (tenantId, operatorName, action, openId, reason, verificationReference, beforeState, afterState)
       VALUES (?, 'import-backup', 'grant', ?, ?, ?, ?, ?)`,
        [
          companyId,
          openId,
          "Administrator re-linked after moving the company from a self-hosted site",
          "Identity already proven by the sign-in provider on this server for the same email address",
          JSON.stringify({ openId: String(admins[0].openId).slice(0, 12) }),
          JSON.stringify({ role: "admin", accessType: "full", isActive: true }),
        ]
      );
    await conn.commit();
    const [others] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT name, email FROM users WHERE isActive = 1 AND accessType <> 'passive' AND id <> ? ORDER BY name",
      [userId]
    );
    const counts: Record<string, number> = {};
    for (const table of [
      "projects",
      "tasks",
      "users",
      "daily_reports",
      "time_entries",
      "documents",
      "drawing_sheets",
      "model_imports",
      "api_tokens",
      "webhooks",
    ])
      counts[table] = await tableCount(conn, table);
    return {
      userId,
      needInvitation: others.map(
        r => `${r.name ?? "(no name)"} <${r.email ?? "no email"}>`
      ),
      counts,
    };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    throw error;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function importBackup(
  options: ImportOptions
): Promise<ImportReport> {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => undefined);
  const id = options.companyId;
  const email = options.adminEmail.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(id))
    throw new Error("Invalid company ID");
  if (!/^[^@\s]+@[^@\s]+$/.test(email))
    throw new Error("A valid administrator email address is required");
  const existing = await getCompanyAccount(id);
  if (options.replace && !existing) throw new Error(`Unknown company: ${id}`);
  if (!options.replace && existing)
    throw new Error(
      `Company ${id} already exists; choose a new ID, or pass --replace to restore over it`
    );

  const work = await mkdtemp(path.join(tmpdir(), "sbp-import-"));
  let createdDatabase: string | null = null;
  let registered = false;
  let reactivate = false;
  const settings = signupSettings(env);
  try {
    const archive = await openArchive(options.source, work, env);
    const tables = Object.keys(archive.manifest.database.rowCounts);
    const rows = Object.values(archive.manifest.database.rowCounts).reduce(
      (a, b) => a + b,
      0
    );
    if (archive.manifest.kind === "control")
      throw new Error("That archive is the company registry, not a company");
    const ownBackup = archive.manifest.kind === "company";
    // A self-hosted site's password logins do not carry over, so its administrator is re-linked to
    // an identity already proven on this server; an address alone is never enough. A company's
    // own backup already holds provider identities and needs no linking.
    let openId: string | null = null;
    if (!ownBackup) {
      const identitySource = await readCompanyConfig(options.adminFrom ?? id);
      if (!identitySource)
        throw new Error(
          "Name a company on this server (--admin-from) where the administrator has already signed in"
        );
      openId = await provenIdentity(identitySource.config.databaseUrl, email);
      if (!openId)
        throw new Error(
          "That email address is not a signed-in administrator of the company named for the identity"
        );
    }
    log(
      `Backup ${archive.label} from ${archive.manifest.createdAt}: ${tables.length} tables, ${rows} rows, ${archive.manifest.data.files} files. Checksum OK.`
    );

    let databaseUrl: string;
    let storageRoot: string;
    if (options.replace) {
      const target = (await readCompanyConfig(id))!;
      databaseUrl = target.config.databaseUrl;
      storageRoot = target.storageRoot;
      // An interrupted replace leaves a marker, so a rerun may finish over its own partial restore.
      const marker = `import:${id}`;
      const [marks] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT v FROM control_meta WHERE k = ?",
        [marker]
      );
      if (!marks.length) {
        const conn = await mysql.createConnection({ uri: databaseUrl });
        const jobs = await tableCount(conn, "projects").finally(() =>
          conn.end().catch(() => undefined)
        );
        if (jobs > 0 && !(ownBackup && options.discardCurrentWork))
          throw new Error(
            `Company ${id} already has ${jobs} job(s); refusing to replace real work`
          );
        await controlPool().query(
          "INSERT INTO control_meta (k, v) VALUES (?, ?)",
          [marker, existing!.status]
        );
      }
      // Keep people out while the tables are swapped; billing state is untouched.
      reactivate = (marks[0]?.v ?? existing!.status) === "active";
      if (existing!.status === "active")
        await updateCompanyBilling(id, { status: "suspended" });
      if (!(await isEmptyDir(storageRoot)))
        await rename(
          storageRoot,
          `${storageRoot}.before-import-${Date.now().toString(36)}`
        );
      await dropAllTables(databaseUrl);
      log(`Company ${id}: empty workspace cleared for the restore.`);
    } else {
      if (!settings.ok)
        throw new Error(
          `Creating a company needs the signup settings: ${settings.reason}`
        );
      const s = settings.settings;
      storageRoot = path.join(s.dataDir, "companies", id);
      if (!(await isEmptyDir(storageRoot)))
        throw new Error("The new company's storage folder is not empty");
      databaseUrl = await createCompanyDatabase(
        s.provisioningUrl,
        databaseNameFor(id),
        { setting: "PROVISIONING_DATABASE_URL", exclusive: true, attempts: 1 }
      );
      createdDatabase = databaseNameFor(id);
    }

    await restoreDatabase(databaseUrl, archive.sqlFile, archive.manifest);
    log(`Database restored; row counts match for all ${tables.length} tables.`);
    await migrateCompanyDatabase(databaseUrl);
    log("Schema brought up to the current version.");
    const linked = await linkAdministrator(databaseUrl, id, email, openId);
    const uploadsPresent = await lstat(archive.uploads)
      .then(s => s.isDirectory())
      .catch(() => false);
    const files = uploadsPresent
      ? await copyUploads(archive.uploads, storageRoot)
      : { copied: 0, bytes: 0, skipped: [] };
    await mkdir(storageRoot, { recursive: true, mode: 0o700 });
    log(
      `Files copied: ${files.copied} (${(files.bytes / 1048576).toFixed(1)} MB), skipped ${files.skipped.length}.`
    );
    const store = options.store === undefined ? fileStore(env) : options.store;
    const placed = store
      ? await placeRestoredFiles(store, id, storageRoot, {
          diskless: diskless(env),
          log,
        })
      : null;
    await matchOwner(storageRoot, env.LOCAL_DATA_DIR || "/data");

    if (!options.replace) {
      const s = (settings as Extract<typeof settings, { ok: true }>).settings;
      const plan = options.plan ?? "internal";
      await insertCompany({
        id,
        name: options.name?.trim() || id,
        hosts: [`${id}.${s.baseDomain}`],
        storageRoot,
        config: {
          databaseUrl,
          env: {
            APP_ID: `steelbuild-${id}`,
            SESSION_SECRET: newSecret(48),
            OIDC_ISSUER: s.oidc.issuer,
            OIDC_CLIENT_ID: s.oidc.clientId,
            OIDC_CLIENT_SECRET: s.oidc.clientSecret,
          },
        },
        plan,
        subscriptionStatus: plan === "trial" ? "trialing" : "active",
        trialEndsAt:
          plan === "trial"
            ? new Date(Date.now() + s.trialDays * 86_400_000)
            : null,
        billingEmail: email,
      });
      registered = true;
    } else {
      if (reactivate) await updateCompanyBilling(id, { status: "active" });
      await controlPool().query("DELETE FROM control_meta WHERE k = ?", [
        `import:${id}`,
      ]);
    }
    return {
      companyId: id,
      mode: options.replace ? "replaced" : "created",
      backupCreatedAt: archive.manifest.createdAt,
      tables: tables.length,
      rows,
      files,
      filesIn: placed ? "bucket" : "disk",
      ...(placed
        ? {
            bucket: {
              copied: placed.copied,
              present: placed.present,
              conflicts: placed.conflicts.length,
            },
          }
        : {}),
      admin: { userId: linked.userId, email },
      needInvitation: linked.needInvitation,
      counts: linked.counts,
    };
  } catch (error) {
    // A new company that did not finish leaves nothing behind. A replace stays suspended so nobody
    // works in a half-restored workspace; rerun the import to finish it.
    if (!options.replace && settings.ok) {
      if (registered) await removeUnservedCompany(id).catch(() => undefined);
      if (createdDatabase)
        await dropCompanyDatabase(
          settings.settings.provisioningUrl,
          createdDatabase
        ).catch(() => undefined);
      await rm(path.join(settings.settings.dataDir, "companies", id), {
        recursive: true,
        force: true,
      }).catch(() => undefined);
    }
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export const isImportPlan = (value: string | undefined): value is PlanKey =>
  value !== undefined && isPlanKey(value);
