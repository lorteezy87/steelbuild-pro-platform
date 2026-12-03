import { CONTROL_POOL_CONNECTIONS } from "./capacity";
import mysql from "mysql2/promise";
import { BAND_COUNT, type StatRow } from "../_core/requestStats";
import { isPlanKey, type PlanKey } from "../../shared/plans";
import { seal, unseal } from "./crypto";

/**
 * Control plane: the one database that knows which companies exist, where each one's data lives,
 * and what each one is paying for. It never holds a company's business data; that stays in the
 * company's own schema.
 *
 * Enabled by CONTROL_DATABASE_URL. Without it the server reads the registry file as before.
 */
export const controlEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  !!env.CONTROL_DATABASE_URL?.trim();

export type CompanyStatus = "provisioning" | "active" | "suspended" | "deleted";

/** What billing and entitlement checks need. Carries no secrets, so it is safe to hold in memory and log. */
export type CompanyAccount = Readonly<{
  id: string;
  name: string;
  status: CompanyStatus;
  plan: PlanKey;
  seats: number;
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  billingEmail: string | null;
}>;

export type CompanyConfig = {
  databaseUrl: string;
  env: Record<string, string>;
};
export type CompanyRecord = CompanyAccount & {
  hosts: string[];
  storageRoot: string;
  config: CompanyConfig;
};

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS control_meta (
    k VARCHAR(64) NOT NULL PRIMARY KEY,
    v VARCHAR(255) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS companies (
    id VARCHAR(63) NOT NULL PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    status ENUM('provisioning','active','suspended','deleted') NOT NULL DEFAULT 'provisioning',
    storageRoot VARCHAR(512) NOT NULL,
    sealedConfig MEDIUMTEXT NOT NULL,
    plan VARCHAR(32) NOT NULL DEFAULT 'trial',
    seats INT NOT NULL DEFAULT 0,
    subscriptionStatus VARCHAR(32) NOT NULL DEFAULT 'none',
    trialEndsAt DATETIME NULL,
    currentPeriodEnd DATETIME NULL,
    cancelAtPeriodEnd TINYINT(1) NOT NULL DEFAULT 0,
    stripeCustomerId VARCHAR(64) NULL,
    stripeSubscriptionId VARCHAR(64) NULL,
    billingEmail VARCHAR(320) NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY companies_stripe_customer (stripeCustomerId),
    UNIQUE KEY companies_stripe_subscription (stripeSubscriptionId)
  )`,
  `CREATE TABLE IF NOT EXISTS company_hosts (
    host VARCHAR(253) NOT NULL PRIMARY KEY,
    companyId VARCHAR(63) NOT NULL,
    KEY company_hosts_company (companyId)
  )`,
  // Attempt counters shared by every app process (signup limits). The bucket is a hash, never an address.
  `CREATE TABLE IF NOT EXISTS rate_windows (
    bucket CHAR(64) NOT NULL PRIMARY KEY,
    windowStart BIGINT NOT NULL,
    hits INT NOT NULL
  )`,
  // Request counts per company in five-minute windows. Every app process adds to the same rows.
  `CREATE TABLE IF NOT EXISTS request_stats (
    windowStart BIGINT NOT NULL,
    company VARCHAR(63) NOT NULL,
    requests INT NOT NULL DEFAULT 0,
    errors INT NOT NULL DEFAULT 0,
    refused INT NOT NULL DEFAULT 0,
    msTotal BIGINT NOT NULL DEFAULT 0,
    b0 INT NOT NULL DEFAULT 0,
    b1 INT NOT NULL DEFAULT 0,
    b2 INT NOT NULL DEFAULT 0,
    b3 INT NOT NULL DEFAULT 0,
    b4 INT NOT NULL DEFAULT 0,
    b5 INT NOT NULL DEFAULT 0,
    b6 INT NOT NULL DEFAULT 0,
    b7 INT NOT NULL DEFAULT 0,
    PRIMARY KEY (windowStart, company)
  )`,
  `CREATE TABLE IF NOT EXISTS billing_events (
    id VARCHAR(255) NOT NULL PRIMARY KEY,
    type VARCHAR(96) NOT NULL,
    companyId VARCHAR(63) NULL,
    receivedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processedAt DATETIME NULL,
    error VARCHAR(500) NULL
  )`,
  `CREATE TABLE IF NOT EXISTS signups (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tokenHash CHAR(64) NOT NULL,
    companyId VARCHAR(63) NOT NULL,
    companyName VARCHAR(160) NOT NULL,
    email VARCHAR(320) NOT NULL,
    status ENUM('pending_verification','provisioning','ready','failed','expired') NOT NULL,
    step VARCHAR(32) NOT NULL DEFAULT 'received',
    error VARCHAR(500) NULL,
    ip VARCHAR(64) NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY signups_token (tokenHash),
    KEY signups_company (companyId),
    KEY signups_status (status, updatedAt)
  )`,
  `CREATE TABLE IF NOT EXISTS terms_acceptances (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    companyId VARCHAR(63) NOT NULL,
    signupId BIGINT NULL,
    email VARCHAR(320) NOT NULL,
    document VARCHAR(32) NOT NULL,
    version VARCHAR(64) NOT NULL,
    acceptedAt DATETIME NOT NULL,
    ip VARCHAR(64) NULL,
    userAgent VARCHAR(400) NULL,
    KEY terms_company (companyId)
  )`,
  `CREATE TABLE IF NOT EXISTS platform_settings (
    name VARCHAR(64) NOT NULL PRIMARY KEY,
    sealedValue TEXT NOT NULL,
    createdAt DATETIME NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS email_suppressions (
    email VARCHAR(320) NOT NULL PRIMARY KEY,
    reason VARCHAR(32) NOT NULL,
    detail VARCHAR(200) NULL,
    createdAt DATETIME NOT NULL
  )`,
];

let pool: { url: string; pool: mysql.Pool } | undefined;

export function controlPool(): mysql.Pool {
  const url = process.env.CONTROL_DATABASE_URL?.trim();
  if (!url) throw new Error("The control database is not configured");
  if (pool?.url !== url) {
    void pool?.pool.end().catch(() => undefined);
    const created = mysql.createPool({
      uri: url,
      connectionLimit: CONTROL_POOL_CONNECTIONS,
      maxIdle: 2,
      idleTimeout: 60_000,
      waitForConnections: true,
      queueLimit: 200,
      connectTimeout: 10_000,
      timezone: "Z",
      dateStrings: false,
      multipleStatements: false,
    });
    // Every time is stored and compared in UTC, whatever the database server's own time zone is.
    created.pool.on("connection", connection =>
      connection.query("SET time_zone = '+00:00'")
    );
    pool = { url, pool: created };
  }
  return pool.pool;
}

export async function closeControlPool() {
  const current = pool;
  pool = undefined;
  await current?.pool.end().catch(() => undefined);
}

type Queryable = Pick<mysql.Pool, "query">;

/** Creates the control schema (if the account may) and its tables. Safe on every boot. */
export async function ensureControlSchema(
  url = process.env.CONTROL_DATABASE_URL?.trim()
) {
  if (!url) throw new Error("The control database is not configured");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("CONTROL_DATABASE_URL is not a valid URL");
  }
  const schema = parsed.pathname.slice(1);
  if (parsed.protocol !== "mysql:" || !/^[A-Za-z0-9_]+$/.test(schema))
    throw new Error(
      "CONTROL_DATABASE_URL must be a mysql:// URL naming a schema of letters, digits and underscores"
    );
  const server = new URL(url);
  server.pathname = "/";
  const connection = await mysql.createConnection(server.toString());
  try {
    // `schema` is validated above, so it is safe as an identifier.
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
    );
    await connection.query(`USE \`${schema}\``);
    for (const statement of STATEMENTS) await connection.query(statement);
  } finally {
    await connection.end();
  }
}

type CompanyRow = mysql.RowDataPacket & {
  id: string;
  name: string;
  status: CompanyStatus;
  storageRoot: string;
  sealedConfig: string;
  plan: string;
  seats: number;
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: number;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  billingEmail: string | null;
};

const account = (row: CompanyRow): CompanyAccount =>
  Object.freeze({
    id: row.id,
    name: row.name,
    status: row.status,
    // An unknown plan (a key removed from the catalog) fails closed to the most limited paid plan.
    plan: isPlanKey(row.plan) ? row.plan : "pro",
    seats: Number(row.seats) || 0,
    subscriptionStatus: row.subscriptionStatus,
    trialEndsAt: row.trialEndsAt,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: !!row.cancelAtPeriodEnd,
    stripeCustomerId: row.stripeCustomerId,
    stripeSubscriptionId: row.stripeSubscriptionId,
    billingEmail: row.billingEmail,
  });

/** Every company that should receive traffic: active ones, and suspended ones so they see why they are blocked. */
export async function listServedCompanies(
  q: Queryable = controlPool()
): Promise<CompanyRecord[]> {
  const [rows] = await q.query<CompanyRow[]>(
    "SELECT * FROM companies WHERE status IN ('active','suspended') ORDER BY id"
  );
  const [hostRows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT host, companyId FROM company_hosts ORDER BY host"
  );
  const hosts = new Map<string, string[]>();
  for (const row of hostRows)
    hosts.set(row.companyId, [...(hosts.get(row.companyId) ?? []), row.host]);
  return rows.map(row => ({
    ...account(row),
    hosts: hosts.get(row.id) ?? [],
    storageRoot: row.storageRoot,
    config: unseal<CompanyConfig>(row.sealedConfig),
  }));
}

export async function getCompanyAccount(
  id: string,
  q: Queryable = controlPool()
): Promise<CompanyAccount | null> {
  const [rows] = await q.query<CompanyRow[]>(
    "SELECT * FROM companies WHERE id = ? LIMIT 1",
    [id]
  );
  return rows[0] ? account(rows[0]) : null;
}

export async function findCompanyByStripe(
  ids: { customerId?: string | null; subscriptionId?: string | null },
  q: Queryable = controlPool()
): Promise<CompanyAccount | null> {
  if (ids.subscriptionId) {
    const [rows] = await q.query<CompanyRow[]>(
      "SELECT * FROM companies WHERE stripeSubscriptionId = ? LIMIT 1",
      [ids.subscriptionId]
    );
    if (rows[0]) return account(rows[0]);
  }
  if (ids.customerId) {
    const [rows] = await q.query<CompanyRow[]>(
      "SELECT * FROM companies WHERE stripeCustomerId = ? LIMIT 1",
      [ids.customerId]
    );
    if (rows[0]) return account(rows[0]);
  }
  return null;
}

export type NewCompany = {
  id: string;
  name: string;
  hosts: string[];
  storageRoot: string;
  config: CompanyConfig;
  plan: PlanKey;
  subscriptionStatus: string;
  trialEndsAt?: Date | null;
  billingEmail?: string | null;
  status?: CompanyStatus;
};

/**
 * Registers a company and its hostnames in one transaction. A taken ID or hostname fails the whole
 * insert (primary keys), so two signups can never share either.
 */
export async function insertCompany(company: NewCompany) {
  const connection = await controlPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      `INSERT INTO companies
        (id, name, status, storageRoot, sealedConfig, plan, subscriptionStatus, trialEndsAt, billingEmail)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        company.id,
        company.name,
        company.status ?? "active",
        company.storageRoot,
        seal(company.config),
        company.plan,
        company.subscriptionStatus,
        company.trialEndsAt ?? null,
        company.billingEmail ?? null,
      ]
    );
    for (const host of company.hosts)
      await connection.query(
        "INSERT INTO company_hosts (host, companyId) VALUES (?,?)",
        [host, company.id]
      );
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    if ((error as { code?: string }).code === "ER_DUP_ENTRY")
      throw new Error("That company ID or hostname is already registered");
    throw error;
  } finally {
    connection.release();
  }
}

/** Operator and bootstrap use: replace a company's hostnames and sealed settings, keeping its billing state. */
export async function updateCompanyConfig(
  id: string,
  change: { hosts: string[]; config: CompanyConfig }
) {
  const connection = await controlPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      "UPDATE companies SET sealedConfig = ? WHERE id = ?",
      [seal(change.config), id]
    );
    await connection.query("DELETE FROM company_hosts WHERE companyId = ?", [
      id,
    ]);
    for (const host of change.hosts)
      await connection.query(
        "INSERT INTO company_hosts (host, companyId) VALUES (?,?)",
        [host, id]
      );
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export async function readCompanyConfig(id: string): Promise<{
  hosts: string[];
  storageRoot: string;
  config: CompanyConfig;
} | null> {
  const q = controlPool();
  const [rows] = await q.query<CompanyRow[]>(
    "SELECT * FROM companies WHERE id = ? LIMIT 1",
    [id]
  );
  if (!rows[0]) return null;
  const [hostRows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT host FROM company_hosts WHERE companyId = ? ORDER BY host",
    [id]
  );
  return {
    hosts: hostRows.map(row => row.host as string),
    storageRoot: rows[0].storageRoot,
    config: unseal<CompanyConfig>(rows[0].sealedConfig),
  };
}

export type BillingChange = Partial<{
  plan: PlanKey;
  seats: number;
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  billingEmail: string | null;
  status: CompanyStatus;
}>;

const BILLING_COLUMNS = [
  "plan",
  "seats",
  "subscriptionStatus",
  "trialEndsAt",
  "currentPeriodEnd",
  "cancelAtPeriodEnd",
  "stripeCustomerId",
  "stripeSubscriptionId",
  "billingEmail",
  "status",
] as const;

export async function updateCompanyBilling(
  id: string,
  change: BillingChange,
  q: Queryable = controlPool()
) {
  const columns = BILLING_COLUMNS.filter(c => change[c] !== undefined);
  if (!columns.length) return;
  await q.query(
    `UPDATE companies SET ${columns.map(c => `${c} = ?`).join(", ")} WHERE id = ?`,
    [...columns.map(c => change[c]), id]
  );
}

/**
 * Webhook receipt. Returns "new" the first time an event ID is seen, "retry" when it was seen but
 * never finished (a crash or an error), and "done" when it was already applied.
 */
export async function claimBillingEvent(
  id: string,
  type: string
): Promise<"new" | "retry" | "done"> {
  const q = controlPool();
  const [result] = await q.query<mysql.ResultSetHeader>(
    "INSERT IGNORE INTO billing_events (id, type) VALUES (?,?)",
    [id, type.slice(0, 96)]
  );
  if (result.affectedRows === 1) return "new";
  const [rows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT processedAt FROM billing_events WHERE id = ?",
    [id]
  );
  return rows[0]?.processedAt ? "done" : "retry";
}

export async function finishBillingEvent(
  id: string,
  outcome: { companyId?: string | null; error?: string | null }
) {
  await controlPool().query(
    `UPDATE billing_events
     SET companyId = COALESCE(?, companyId), error = ?, processedAt = IF(? IS NULL, UTC_TIMESTAMP(), processedAt)
     WHERE id = ?`,
    [
      outcome.companyId ?? null,
      outcome.error?.slice(0, 500) ?? null,
      outcome.error ?? null,
      id,
    ]
  );
}

export type TermsAcceptance = {
  companyId: string;
  signupId?: number | null;
  email: string;
  document: string;
  version: string;
  acceptedAt: Date;
  ip?: string | null;
  userAgent?: string | null;
};

export async function recordTermsAcceptances(
  rows: TermsAcceptance[],
  q: Queryable = controlPool()
) {
  for (const row of rows)
    await q.query(
      `INSERT INTO terms_acceptances (companyId, signupId, email, document, version, acceptedAt, ip, userAgent)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        row.companyId,
        row.signupId ?? null,
        row.email,
        row.document,
        row.version,
        row.acceptedAt,
        row.ip?.slice(0, 64) ?? null,
        row.userAgent?.slice(0, 400) ?? null,
      ]
    );
}

export async function listTermsAcceptances(companyId: string) {
  const [rows] = await controlPool().query<mysql.RowDataPacket[]>(
    "SELECT email, document, version, acceptedAt FROM terms_acceptances WHERE companyId = ? ORDER BY id",
    [companyId]
  );
  return rows.map(row => ({
    email: row.email as string,
    document: row.document as string,
    version: row.version as string,
    acceptedAt: row.acceptedAt as Date,
  }));
}

/** Every company ID on record, whatever its status, so a new signup can never reuse a name. */
export async function listCompanyIds(q: Queryable = controlPool()) {
  const [rows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT id FROM companies"
  );
  return rows.map(row => row.id as string);
}

export async function countCompanies(q: Queryable = controlPool()) {
  const [rows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) n FROM companies WHERE status <> 'deleted'"
  );
  return Number(rows[0]?.n ?? 0);
}

/** Removes a company that was registered moments ago and never served. Not for live companies. */
export async function removeUnservedCompany(id: string) {
  const connection = await controlPool().getConnection();
  try {
    await connection.beginTransaction();
    await connection.query("DELETE FROM company_hosts WHERE companyId = ?", [
      id,
    ]);
    await connection.query("DELETE FROM companies WHERE id = ?", [id]);
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

/**
 * Count one attempt in a fixed window and return the count so far, across every app process. Windows
 * are aligned to the clock, so all processes agree on where one ends without talking to each other.
 */
export async function countAttempt(
  bucket: string,
  windowMs: number,
  now = Date.now()
): Promise<number> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const q = controlPool();
  // hits is assigned first, so it still sees the stored windowStart when deciding whether to start over.
  await q.query(
    `INSERT INTO rate_windows (bucket, windowStart, hits) VALUES (?, ?, 1)
     ON DUPLICATE KEY UPDATE
       hits = IF(windowStart = VALUES(windowStart), hits + 1, 1),
       windowStart = VALUES(windowStart)`,
    [bucket, windowStart]
  );
  const [rows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT hits FROM rate_windows WHERE bucket = ? AND windowStart = ?",
    [bucket, windowStart]
  );
  // About one call in fifty also clears out windows that ended long ago.
  if (Math.random() < 0.02)
    void q
      .query("DELETE FROM rate_windows WHERE windowStart < ?", [
        windowStart - 2 * windowMs,
      ])
      .catch(() => undefined);
  return Number(rows[0]?.hits ?? 1);
}

const STAT_KEEP_MS = 35 * 24 * 60 * 60_000;

/** Adds one process's counts to the shared rows. Safe to call from every process at once. */
export async function addRequestStats(
  rows: StatRow[],
  q: Queryable = controlPool()
) {
  if (!rows.length) return;
  const bands = Array.from({ length: BAND_COUNT }, (_, i) => `b${i}`);
  const columns = [
    "windowStart",
    "company",
    "requests",
    "errors",
    "refused",
    "msTotal",
    ...bands,
  ];
  const added = ["requests", "errors", "refused", "msTotal", ...bands];
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await q.query(
      `INSERT INTO request_stats (${columns.join(", ")}) VALUES ${chunk
        .map(() => `(${columns.map(() => "?").join(", ")})`)
        .join(", ")}
       ON DUPLICATE KEY UPDATE ${added
         .map(c => `${c} = ${c} + VALUES(${c})`)
         .join(", ")}`,
      chunk.flatMap(r => [
        r.windowStart,
        r.company.slice(0, 63),
        r.requests,
        r.errors,
        r.refused,
        r.msTotal,
        ...r.bands,
      ])
    );
  }
  // About one save in fifty also clears out windows older than five weeks.
  if (Math.random() < 0.02)
    void q
      .query("DELETE FROM request_stats WHERE windowStart < ?", [
        Date.now() - STAT_KEEP_MS,
      ])
      .catch(() => undefined);
}

export async function readRequestStats(
  sinceMs: number,
  q: Queryable = controlPool()
): Promise<StatRow[]> {
  const [rows] = await q.query<mysql.RowDataPacket[]>(
    "SELECT * FROM request_stats WHERE windowStart >= ? ORDER BY windowStart, company",
    [sinceMs]
  );
  return rows.map(r => ({
    windowStart: Number(r.windowStart),
    company: String(r.company),
    requests: Number(r.requests),
    errors: Number(r.errors),
    refused: Number(r.refused),
    msTotal: Number(r.msTotal),
    bands: Array.from({ length: BAND_COUNT }, (_, i) => Number(r[`b${i}`])),
  }));
}
