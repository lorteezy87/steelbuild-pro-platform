import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { validateTenants } from "./tenancy";

/**
 * Hosted bootstrap: lets a container platform (Railway, Docker) stand up shared hosting from settings
 * alone, with no operator shell. On each boot it makes sure the company named by BOOTSTRAP_COMPANY_ID
 * exists (its own schema, its own restricted database account, its own session secret, an entry in the
 * private registry), then the caller applies migrations to every company in the registry.
 *
 * It replaces the hand-built registry and the offline provisioning script for the simple case of one
 * operator-owned server. The offline script (scripts/provision-company.ts) remains for operators who
 * want its change-control records.
 *
 * Secrets: the company database password and session secret are generated here and written only to the
 * registry file (mode 0600) on the private volume. Nothing secret is logged or passed on a command line.
 */

type Entry = {
  id: string;
  hosts: string[];
  databaseUrl: string;
  storageRoot: string;
  env: Record<string, string>;
};

export type BootstrapSettings = {
  registryFile: string;
  dataDir: string;
  companyId?: string;
  host?: string;
  adminDatabaseUrl?: string;
  oidcIssuer?: string;
  oidcClientId?: string;
  oidcClientSecret?: string;
  adminEmail?: string;
};

export function bootstrapSettings(
  env: NodeJS.ProcessEnv = process.env
): BootstrapSettings {
  const dataDir = env.LOCAL_DATA_DIR || "/data";
  const value = (key: string) => env[key]?.trim() || undefined;
  return {
    dataDir,
    registryFile:
      value("TENANTS_CONFIG_FILE") ??
      path.join(dataDir, "private", "tenants.json"),
    companyId: value("BOOTSTRAP_COMPANY_ID"),
    host: value("BOOTSTRAP_HOST")?.toLowerCase(),
    adminDatabaseUrl: value("BOOTSTRAP_ADMIN_DATABASE_URL"),
    oidcIssuer: value("OIDC_ISSUER"),
    oidcClientId: value("OIDC_CLIENT_ID"),
    oidcClientSecret: value("OIDC_CLIENT_SECRET"),
    adminEmail: value("BOOTSTRAP_ADMIN_EMAIL")?.toLowerCase(),
  };
}

function readRegistry(file: string): Entry[] {
  if (!existsSync(file)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("Company registry exists but is not valid JSON");
  }
  if (!Array.isArray(parsed))
    throw new Error("Company registry must be a list");
  return parsed as Entry[];
}

/** Write-then-rename so a crash never leaves a half-written registry; owner-only permissions. */
function writeRegistry(file: string, entries: Entry[]) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(entries, null, 2) + "\n", {
    mode: 0o600,
  });
  renameSync(temporary, file);
  chmodSync(file, 0o600);
}

/** Schema and account name: letters and digits only (no grant wildcards), within MySQL's 32-character limit. */
export function databaseNameFor(companyId: string) {
  return `sbp${companyId.replace(/[^a-z0-9]/g, "")}`.slice(0, 32);
}

const secret = (bytes: number) => randomBytes(bytes).toString("base64url");

async function connectWhenReady(url: string, attempts = 24) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await mysql.createConnection(url);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      // Wrong credentials or a bad URL will not fix themselves; only wait for a server still starting.
      const waiting = [
        "ECONNREFUSED",
        "ENOTFOUND",
        "ETIMEDOUT",
        "EAI_AGAIN",
        "ECONNRESET",
        "PROTOCOL_CONNECTION_LOST",
      ].includes(code);
      if (!waiting || attempt >= attempts)
        throw new Error(
          `Cannot reach the database with BOOTSTRAP_ADMIN_DATABASE_URL (${code || "connection failed"})`
        );
      console.log(
        `[bootstrap] database not ready; retrying in 5s (${attempt}/${attempts})`
      );
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

/**
 * Creates the company's schema and its own account, limited to that schema. If the account already
 * exists (an earlier boot got this far but the registry was lost), its password is reset: this code is
 * the only writer of that account name and the old password is unrecoverable.
 */
async function createCompanyDatabase(adminUrl: string, name: string) {
  let admin: URL;
  try {
    admin = new URL(adminUrl);
  } catch {
    throw new Error("BOOTSTRAP_ADMIN_DATABASE_URL is not a valid URL");
  }
  if (admin.protocol !== "mysql:" || !admin.hostname)
    throw new Error("BOOTSTRAP_ADMIN_DATABASE_URL must be a mysql:// URL");
  if (!/^[a-z0-9]+$/.test(name)) throw new Error("Invalid company schema name");
  const password = secret(24);
  const connection = await connectWhenReady(adminUrl);
  try {
    // `name` is validated to letters and digits above, so it is safe as an identifier.
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
    );
    await connection.query("CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?", [
      name,
      password,
    ]);
    await connection.query("ALTER USER ?@'%' IDENTIFIED BY ?", [
      name,
      password,
    ]);
    await connection.query(`GRANT ALL PRIVILEGES ON \`${name}\`.* TO ?@'%'`, [
      name,
    ]);
  } finally {
    await connection.end();
  }
  const url = new URL(`mysql://${admin.host}/${name}`);
  url.username = name;
  url.password = password;
  return url.toString();
}

/**
 * Ensure the configured company exists in the registry and return every company to migrate.
 * Safe to run on every boot: an existing company keeps its database, password and session secret, and
 * only picks up changed hostname and sign-in settings (so a typo is fixed by editing a setting).
 */
export async function ensureHostedCompany(
  settings: BootstrapSettings
): Promise<{
  created: boolean;
  companies: { id: string; databaseUrl: string }[];
}> {
  const entries = readRegistry(settings.registryFile);
  let created = false;
  if (settings.companyId) {
    const id = settings.companyId;
    if (!/^[a-z][a-z0-9-]{1,62}$/.test(id))
      throw new Error(
        "BOOTSTRAP_COMPANY_ID must be a lowercase slug such as 'pilot'"
      );
    const missing = (
      [
        ["BOOTSTRAP_HOST", settings.host],
        ["OIDC_ISSUER", settings.oidcIssuer],
        ["OIDC_CLIENT_ID", settings.oidcClientId],
        ["OIDC_CLIENT_SECRET", settings.oidcClientSecret],
      ] as const
    )
      .filter(([, v]) => !v)
      .map(([k]) => k);
    if (missing.length)
      throw new Error(`Missing required settings: ${missing.join(", ")}`);
    if (
      settings.adminEmail &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.adminEmail)
    )
      throw new Error("BOOTSTRAP_ADMIN_EMAIL is not an email address");

    const signIn: Record<string, string> = {
      OIDC_ISSUER: settings.oidcIssuer!,
      OIDC_CLIENT_ID: settings.oidcClientId!,
      OIDC_CLIENT_SECRET: settings.oidcClientSecret!,
    };
    if (settings.adminEmail) signIn.BOOTSTRAP_ADMIN_EMAIL = settings.adminEmail;

    const existing = entries.find(entry => entry.id === id);
    if (existing) {
      existing.hosts = [settings.host!];
      const kept = { ...existing.env };
      delete kept.BOOTSTRAP_ADMIN_EMAIL;
      existing.env = { ...kept, ...signIn };
    } else {
      if (!settings.adminDatabaseUrl)
        throw new Error(
          "Missing required settings: BOOTSTRAP_ADMIN_DATABASE_URL"
        );
      const name = databaseNameFor(id);
      console.log(`[bootstrap] creating company "${id}"`);
      const databaseUrl = await createCompanyDatabase(
        settings.adminDatabaseUrl,
        name
      );
      entries.push({
        id,
        hosts: [settings.host!],
        databaseUrl,
        storageRoot: path.join(settings.dataDir, "companies", id),
        env: {
          APP_ID: `steelbuild-${id}`,
          SESSION_SECRET: secret(48),
          ...signIn,
        },
      });
      created = true;
    }
    // Refuse to save anything the server itself would reject at startup.
    validateTenants(entries);
    writeRegistry(settings.registryFile, entries);
  } else if (!entries.length) {
    throw new Error(
      "Shared hosting has no companies: set BOOTSTRAP_COMPANY_ID (with BOOTSTRAP_HOST and the sign-in settings) or provide a registry"
    );
  }
  return {
    created,
    companies: entries.map(({ id, databaseUrl }) => ({ id, databaseUrl })),
  };
}
