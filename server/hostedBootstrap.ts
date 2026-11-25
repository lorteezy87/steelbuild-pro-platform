import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  controlEnabled,
  ensureControlSchema,
  insertCompany,
  listServedCompanies,
  updateCompanyConfig,
} from "./control/store";
import {
  createCompanyDatabase,
  databaseNameFor,
  newSecret as secret,
} from "./provisioning";
import { validateTenants } from "./tenancy";

export { databaseNameFor };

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
  const control = controlEnabled();
  let entries: Entry[];
  if (control) {
    await ensureControlSchema();
    // One-time move: companies still listed only in the registry file are copied into the control
    // database as operator-owned (never billed). The file is left in place as a record.
    const known = new Set((await listServedCompanies()).map(c => c.id));
    for (const entry of readRegistry(settings.registryFile)) {
      if (known.has(entry.id)) continue;
      validateTenants([entry]);
      await insertCompany({
        id: entry.id,
        name: entry.id,
        hosts: entry.hosts,
        storageRoot: entry.storageRoot,
        config: { databaseUrl: entry.databaseUrl, env: entry.env },
        plan: "internal",
        subscriptionStatus: "none",
      });
      console.log(
        `[bootstrap] company "${entry.id}" moved into the control database`
      );
    }
    entries = (await listServedCompanies()).map(c => ({
      id: c.id,
      hosts: c.hosts,
      databaseUrl: c.config.databaseUrl,
      storageRoot: c.storageRoot,
      env: c.config.env,
    }));
  } else entries = readRegistry(settings.registryFile);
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
        name,
        { setting: "BOOTSTRAP_ADMIN_DATABASE_URL", exclusive: false }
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
    if (control) {
      const entry = entries.find(e => e.id === id)!;
      const config = { databaseUrl: entry.databaseUrl, env: entry.env };
      if (created)
        await insertCompany({
          id,
          name: id,
          hosts: entry.hosts,
          storageRoot: entry.storageRoot,
          config,
          plan: "internal",
          subscriptionStatus: "none",
        });
      else await updateCompanyConfig(id, { hosts: entry.hosts, config });
    } else writeRegistry(settings.registryFile, entries);
  } else if (!entries.length && !control) {
    throw new Error(
      "Shared hosting has no companies: set BOOTSTRAP_COMPANY_ID (with BOOTSTRAP_HOST and the sign-in settings) or provide a registry"
    );
  }
  return {
    created,
    companies: entries.map(({ id, databaseUrl }) => ({ id, databaseUrl })),
  };
}
