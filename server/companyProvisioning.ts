/** Offline operator tooling. Deliberately not imported by the application server. */
import mysql from "mysql2/promise";
import {
  readFile,
  open,
  rename,
  lstat,
  realpath,
  mkdir,
  stat,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { validateTenants, type Tenant } from "./tenancy";
import { assertTenantGrants } from "./tenantStartup";

export type CompanyManifest = {
  version: 1;
  operationId: string;
  privatePathsVerified: true;
  operator: string;
  reason: string;
  verificationReference: string;
  tenant: {
    id: string;
    hosts: string[];
    storageRoot: string;
    env: Record<string, string>;
  };
  database: {
    host: string;
    port: number;
    schema: string;
    username: string;
    accountHost: string;
  };
  initialAdmin: { openId: string; name?: string; email?: string };
  baseRegistry: string | null;
  candidateRegistry: string;
};
type Journal = {
  fingerprint: string;
  serverId: string;
  password: string;
  sessionSecret: string;
  done: string[];
  pending?: string;
};
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
async function exists(p: string) {
  try {
    await lstat(p);
    return true;
  } catch (e: any) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
function contained(p: string, root: string) {
  const r = path.relative(root, p);
  return (
    !r || (!r.startsWith(".." + path.sep) && r !== ".." && !path.isAbsolute(r))
  );
}
async function privatePath(
  p: string,
  sourceRoot: string,
  allowMissing = false
) {
  if (!path.isAbsolute(p) || contained(path.resolve(p), sourceRoot))
    throw new Error("Operator paths must be absolute and outside source");
  let cursor = path.resolve(p);
  while (true) {
    if (await exists(cursor)) {
      if ((await lstat(cursor)).isSymbolicLink())
        throw new Error("Operator paths cannot contain symlinks or junctions");
    } else if (cursor !== p || !allowMissing)
      throw new Error("Private parent directory must already exist");
    const next = path.dirname(cursor);
    if (next === cursor) break;
    cursor = next;
  }
  const parent = await realpath(path.dirname(p));
  if (contained(parent, sourceRoot))
    throw new Error("Operator path resolves inside source");
  if (process.platform !== "win32") {
    const s = await stat((await exists(p)) ? p : parent);
    if ((s.mode & 0o077) !== 0)
      throw new Error(
        "Private files/directories must exclude group and other permissions"
      );
  }
}
async function atomicJson(file: string, value: unknown) {
  const temp = file + "." + randomBytes(12).toString("hex") + ".tmp";
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(value, null, 2) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
  // Persist directory entry on POSIX. Windows durability also depends on the host filesystem.
  if (process.platform !== "win32") {
    const dir = await open(path.dirname(file), "r");
    try {
      await dir.sync();
    } finally {
      await dir.close();
    }
  }
}
export async function provisionCompany(
  manifestFile: string,
  apply: boolean,
  adminUrl: string,
  sourceRoot = process.cwd()
) {
  await privatePath(manifestFile, await realpath(sourceRoot));
  const lockPath = manifestFile + ".lock";
  await privatePath(lockPath, await realpath(sourceRoot), true);
  const lock = await open(lockPath, "wx", 0o600);
  let candidateLock: Awaited<ReturnType<typeof open>> | undefined;
  let candidateLockPath: string | undefined;
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid }));
    await lock.sync();
    const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
    candidateLockPath = manifest.candidateRegistry + ".lock";
    await privatePath(candidateLockPath, await realpath(sourceRoot), true);
    candidateLock = await open(candidateLockPath, "wx", 0o600);
    return await runProvisioning(manifestFile, apply, adminUrl, sourceRoot);
  } finally {
    if (candidateLock) {
      await candidateLock.close();
      await unlink(candidateLockPath!);
    }
    await lock.close();
    await unlink(lockPath);
  }
}
async function runProvisioning(
  manifestFile: string,
  apply: boolean,
  adminUrl: string,
  sourceRoot: string
) {
  sourceRoot = await realpath(sourceRoot);
  await privatePath(manifestFile, sourceRoot);
  const raw = await readFile(manifestFile, "utf8");
  const m = JSON.parse(raw) as CompanyManifest;
  if (
    m.version !== 1 ||
    m.privatePathsVerified !== true ||
    !/^[a-zA-Z0-9-]{16,80}$/.test(m.operationId ?? "") ||
    ![m.operator, m.reason, m.verificationReference].every(
      v => typeof v === "string" && v.trim().length > 0
    ) ||
    m.operator.length > 255 ||
    !m.initialAdmin?.openId ||
    m.initialAdmin.openId.length > 64 ||
    /^(local:|desktop:|cron_)/.test(m.initialAdmin.openId) ||
    !/^[A-Za-z0-9]+$/.test(m.database?.schema ?? "") ||
    !/^ks[a-zA-Z0-9]{1,29}$/.test(m.database.username ?? "") ||
    !/^[a-zA-Z0-9.:-]+$/.test(m.database.accountHost ?? "") ||
    !Number.isInteger(m.database.port) ||
    m.database.port < 1 ||
    m.database.port > 65535
  )
    throw new Error(
      "Invalid manifest or missing operator identity/privacy verification"
    );
  if (
    m.tenant.env.MANUS_JWT_SECRET ||
    !m.tenant.env.MANUS_OAUTH_API_URL ||
    !m.tenant.env.MANUS_OAUTH_PORTAL_URL
  )
    throw new Error(
      "Explicit OAuth configuration is required; session secrets are generated by this command"
    );
  const journalFile = manifestFile + ".state.json";
  await privatePath(journalFile, sourceRoot, true);
  await privatePath(m.candidateRegistry, sourceRoot, true);
  await privatePath(m.tenant.storageRoot, sourceRoot, true);
  if (
    new Set(
      [
        manifestFile,
        journalFile,
        m.candidateRegistry,
        m.tenant.storageRoot,
        m.baseRegistry,
      ]
        .filter(Boolean)
        .map(p => path.resolve(p!))
    ).size !== (m.baseRegistry ? 5 : 4)
  )
    throw new Error("Operator paths must be distinct");
  let base: any[] = [];
  let baseRaw = "[]";
  if (m.baseRegistry) {
    await privatePath(m.baseRegistry, sourceRoot);
    baseRaw = await readFile(m.baseRegistry, "utf8");
    base = JSON.parse(baseRaw);
    validateTenants(base);
  }
  for (const file of [
    manifestFile,
    journalFile,
    m.candidateRegistry,
    m.baseRegistry,
  ].filter(Boolean) as string[])
    for (const root of [...base.map(t => t.storageRoot), m.tenant.storageRoot])
      if (
        contained(path.resolve(file), path.resolve(root)) ||
        contained(path.resolve(root), path.resolve(file))
      )
        throw new Error("Operator files and company storage must not overlap");
  const adminEndpoint = new URL(adminUrl);
  if (
    adminEndpoint.hostname.toLowerCase() !== m.database.host.toLowerCase() ||
    Number(adminEndpoint.port || 3306) !== m.database.port
  )
    throw new Error(
      "Privileged and runtime endpoints must use exactly the same host and port"
    );
  const migrationJournal = JSON.parse(
    await readFile(path.join(sourceRoot, "drizzle/meta/_journal.json"), "utf8")
  );
  const migrations: { tag: string; when: number; sql: string }[] = [];
  for (const e of migrationJournal.entries)
    migrations.push({
      ...e,
      sql: await readFile(
        path.join(sourceRoot, "drizzle", e.tag + ".sql"),
        "utf8"
      ),
    });
  const fingerprint = digest(
    JSON.stringify({ manifest: JSON.parse(raw), baseRaw, migrations })
  );
  let state: Journal | undefined = (await exists(journalFile))
    ? JSON.parse(await readFile(journalFile, "utf8"))
    : undefined;
  if (state && state.fingerprint !== fingerprint)
    throw new Error(
      "Manifest, base registry or migrations changed; restore original inputs before resuming"
    );
  const url = new URL("mysql://localhost");
  url.hostname = m.database.host;
  url.port = String(m.database.port);
  url.username = m.database.username;
  url.password = state?.password ?? "planning-placeholder";
  url.pathname = "/" + m.database.schema;
  const tenant: Tenant = {
    ...m.tenant,
    databaseUrl: url.toString(),
    env: {
      ...m.tenant.env,
      MANUS_JWT_SECRET:
        state?.sessionSecret ?? "planning-placeholder-session-secret-32",
    },
  };
  validateTenants([...base, tenant]);
  const connection = await mysql.createConnection(adminUrl);
  let locked = false;
  try {
    const [lock] = await connection.query<any[]>(
      "SELECT GET_LOCK('keystone:company-provisioning:v1',0) acquired"
    );
    if (lock[0].acquired !== 1)
      throw new Error(
        "Another operator provisioning run holds the server lock"
      );
    locked = true;
    const [identity] = await connection.query<any[]>(
      "SELECT @@server_uuid serverId"
    );
    const serverId = identity[0].serverId;
    if (state && state.serverId !== serverId)
      throw new Error("Provisioning server differs from journal");
    const [schemas] = await connection.query<any[]>(
      "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?",
      [m.database.schema]
    );
    const [accounts] = await connection.query<any[]>(
      "SELECT User FROM mysql.user WHERE User=?",
      [m.database.username]
    );
    if (
      !state &&
      (schemas.length ||
        accounts.length ||
        (await exists(m.tenant.storageRoot)) ||
        (await exists(m.candidateRegistry)))
    )
      throw new Error(
        "Requested resource already exists; refusing to adopt it"
      );
    if (state?.pending)
      throw new Error(
        "Ambiguous interrupted step " +
          state.pending +
          "; operator reconciliation required (see provisioning guide)"
      );
    if (!apply)
      return {
        status: "planned",
        tenant: m.tenant.id,
        migrations: migrations.length,
        activation: false,
      };
    if (!state) {
      state = {
        fingerprint,
        serverId,
        password: randomBytes(36).toString("base64url"),
        sessionSecret: randomBytes(48).toString("base64url"),
        done: [],
      };
      await atomicJson(journalFile, state);
    }
    url.password = state.password;
    const finalTenant = {
      ...tenant,
      databaseUrl: url.toString(),
      env: { ...tenant.env, MANUS_JWT_SECRET: state.sessionSecret },
    };
    async function step(name: string, fn: () => Promise<unknown>) {
      if (state!.done.includes(name)) return;
      state!.pending = name;
      await atomicJson(journalFile, state);
      await fn();
      state!.done.push(name);
      delete state!.pending;
      await atomicJson(journalFile, state);
    }
    await step("create-schema", async () => {
      await connection.query("CREATE DATABASE ?? CHARACTER SET utf8mb4", [
        m.database.schema,
      ]);
      await connection.query(
        "CREATE TABLE ??.__keystone_provisioning_owner (id INT PRIMARY KEY, operationId VARCHAR(80) NOT NULL, fingerprint CHAR(64) NOT NULL)",
        [m.database.schema]
      );
      await connection.query(
        "INSERT INTO ??.__keystone_provisioning_owner VALUES (1,?,?)",
        [m.database.schema, m.operationId, fingerprint]
      );
    });
    await connection.query("USE ??", [m.database.schema]);
    const [ownership] = await connection.query<any[]>(
      "SELECT operationId,fingerprint FROM __keystone_provisioning_owner WHERE id=1"
    );
    if (
      ownership[0]?.operationId !== m.operationId ||
      ownership[0]?.fingerprint !== fingerprint
    )
      throw new Error("Schema ownership changed; refusing to resume");
    await step("migration-ledger", () =>
      connection.query(
        "CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)"
      )
    );
    for (const migration of migrations) {
      const statements = migration.sql
        .split("--> statement-breakpoint")
        .map(s => s.trim())
        .filter(Boolean);
      for (let i = 0; i < statements.length; i++)
        await step("migration:" + migration.tag + ":" + i, () =>
          connection.query(statements[i])
        );
      await step("record:" + migration.tag, () =>
        connection.execute(
          "INSERT INTO __drizzle_migrations (hash,created_at) VALUES (?,?)",
          [digest(migration.sql), migration.when]
        )
      );
    }
    await step("initial-admin", async () => {
      await connection.beginTransaction();
      try {
        await connection.execute(
          "INSERT INTO users (openId,name,email,role,accessType,isActive) VALUES (?,?,?,'admin','full',true)",
          [
            m.initialAdmin.openId,
            m.initialAdmin.name ?? null,
            m.initialAdmin.email ?? null,
          ]
        );
        await connection.execute(
          "INSERT INTO tenant_membership_audit (tenantId,operatorName,action,openId,reason,verificationReference,beforeState,afterState) VALUES (?,?,'grant',?,?,?,NULL,?)",
          [
            m.tenant.id,
            m.operator,
            m.initialAdmin.openId,
            m.reason,
            m.verificationReference,
            JSON.stringify({
              role: "admin",
              accessType: "full",
              isActive: true,
              operationId: m.operationId,
            }),
          ]
        );
        await connection.commit();
      } catch (e) {
        await connection.rollback();
        throw e;
      }
    });
    await step("create-account", () =>
      connection.query("CREATE USER ?@? IDENTIFIED BY ?", [
        m.database.username,
        m.database.accountHost,
        state!.password,
      ])
    );
    await step("restrict-grants", () =>
      connection.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ??.* TO ?@?", [
        m.database.schema,
        m.database.username,
        m.database.accountHost,
      ])
    );
    await step("private-storage", () =>
      mkdir(m.tenant.storageRoot, { mode: 0o700 })
    );
    // Validate the actual runtime route/account and all existing registry accounts before staging.
    const seenSchemas = new Set<string>(),
      seenAccounts = new Set<string>();
    for (const t of validateTenants([...base, finalTenant])) {
      const c = await mysql.createConnection(t.databaseUrl);
      try {
        const [grants] = await c.query<any[]>("SHOW GRANTS FOR CURRENT_USER()");
        assertTenantGrants(
          grants.map(r => String(Object.values(r)[0])),
          t
        );
        const [actual] = await c.query<any[]>(
          "SELECT @@server_uuid serverId,DATABASE() db,CURRENT_USER() account"
        );
        const a = actual[0];
        if (a.db !== new URL(t.databaseUrl).pathname.slice(1))
          throw new Error("Runtime selected unexpected database");
        if (t.id === finalTenant.id && a.serverId !== serverId)
          throw new Error("Runtime database resolves to another server");
        const sk = a.serverId + "/" + String(a.db).toLowerCase(),
          ak = a.serverId + "/" + a.account;
        if (seenSchemas.has(sk) || seenAccounts.has(ak))
          throw new Error("Registry database aliases overlap");
        seenSchemas.add(sk);
        seenAccounts.add(ak);
        for (const table of [
          "tenant_membership_audit",
          "model_workspace_events",
          "tenant_invitations",
          "report_schedule_runs",
          "report_schedule_receipts",
        ])
          await c.query("SELECT id FROM ?? LIMIT 0", [table]);
        await c.query(
          "SELECT claimToken,leaseExpiresAt FROM webhook_deliveries LIMIT 0"
        );
        await c.query(
          "SELECT recomputeAttempts,recomputeFailedAt FROM daily_report_postings LIMIT 0"
        );
      } finally {
        await c.end();
      }
    }
    if (m.baseRegistry && (await readFile(m.baseRegistry, "utf8")) !== baseRaw)
      throw new Error("Base registry changed during provisioning");
    const candidate = [...base, finalTenant];
    if (state.done.includes("stage-registry")) {
      if (
        JSON.stringify(
          JSON.parse(await readFile(m.candidateRegistry, "utf8"))
        ) !== JSON.stringify(candidate)
      )
        throw new Error("Candidate registry changed after staging");
    } else {
      if (await exists(m.candidateRegistry))
        throw new Error(
          "Candidate path already exists; refusing to overwrite it"
        );
      await step("stage-registry", () =>
        atomicJson(m.candidateRegistry, candidate)
      );
    }
    return { status: "staged", tenant: m.tenant.id, activation: false };
  } finally {
    if (locked)
      await connection.query(
        "SELECT RELEASE_LOCK('keystone:company-provisioning:v1')"
      );
    await connection.end();
  }
}
