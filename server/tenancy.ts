import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, realpathSync, existsSync } from "node:fs";
import path from "node:path";
import type { RequestHandler } from "express";
import { randomUUID } from "node:crypto";

export type Tenant = Readonly<{
  id: string;
  hosts: string[];
  databaseUrl: string;
  storageRoot: string;
  env: Record<string, string>;
}>;
const scope = new AsyncLocalStorage<Tenant>();
export const sharedHosting = () => process.env.SHARED_HOSTING === "true";
export const currentTenant = () => scope.getStore();
export function requireTenant(): Tenant {
  const tenant = currentTenant();
  if (!tenant) throw new Error("Company context is required");
  return tenant;
}
/** Internal server/job API. Never accept a tenant object from a request payload. */
export function runWithTenant<T>(tenant: Tenant, fn: () => T): T {
  return scope.run(tenant, fn);
}
const keys = new Set([
  // Provider-neutral names. APP_ID and SESSION_SECRET replace MANUS_PROJECT_ID and MANUS_JWT_SECRET,
  // which are still accepted so existing registries keep working.
  "APP_ID",
  "SESSION_SECRET",
  "OIDC_ISSUER",
  "OIDC_CLIENT_ID",
  "OIDC_CLIENT_SECRET",
  // One-time first-administrator claim for a company created by the hosted bootstrap.
  "BOOTSTRAP_ADMIN_EMAIL",
  "MANUS_PROJECT_ID",
  "MANUS_JWT_SECRET",
  "MANUS_OAUTH_API_URL",
  "MANUS_OAUTH_PORTAL_URL",
  "MANUS_API_URL",
  "MANUS_API_KEY",
  "MANUS_API_BROWSER_KEY",
]);
export function validateTenants(input: unknown): Tenant[] {
  if (!Array.isArray(input) || !input.length || input.length > 500)
    throw new Error("Company registry requires 1–500 entries");
  const ids = new Set(),
    hosts = new Set(),
    databases = new Set(),
    accounts = new Set(),
    secrets = new Set(),
    integrationKeys = new Set();
  const roots: string[] = [];
  return input.map(value => {
    if (
      !value ||
      typeof value !== "object" ||
      Object.keys(value).some(
        k => !["id", "hosts", "databaseUrl", "storageRoot", "env"].includes(k)
      )
    )
      throw new Error("Invalid company registry fields");
    const { id, hosts: names, databaseUrl, storageRoot, env } = value;
    if (
      typeof id !== "string" ||
      !/^[a-z][a-z0-9-]{1,62}$/.test(id) ||
      ids.has(id)
    )
      throw new Error("Company IDs must be unique stable slugs");
    ids.add(id);
    if (
      !Array.isArray(names) ||
      !names.length ||
      names.some(
        h =>
          typeof h !== "string" ||
          !/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/.test(h) ||
          hosts.has(h)
      )
    )
      throw new Error(
        "Company hostnames must be explicit, unique and lowercase"
      );
    for (const h of names) {
      if (hosts.has(h)) throw new Error("Duplicate company hostname");
      hosts.add(h);
    }
    let uri: URL;
    try {
      uri = new URL(databaseUrl);
    } catch {
      throw new Error("Invalid company database URL");
    }
    const schema = uri.pathname.slice(1),
      username = decodeURIComponent(uri.username);
    if (
      uri.protocol !== "mysql:" ||
      !uri.hostname ||
      !uri.password ||
      !username ||
      username.toLowerCase() === "root" ||
      !/^[A-Za-z0-9]+$/.test(schema) ||
      uri.search ||
      uri.hash
    )
      throw new Error(
        "Company database requires a dedicated non-root account and an alphanumeric MySQL schema (no grant wildcards)"
      );
    const server = `${uri.hostname.toLowerCase()}:${uri.port || 3306}`;
    if (
      databases.has(`${server}/${schema.toLowerCase()}`) ||
      accounts.has(`${server}/${username}`)
    )
      throw new Error(
        "Each company requires its own schema and database account"
      );
    databases.add(`${server}/${schema.toLowerCase()}`);
    accounts.add(`${server}/${username}`);
    if (typeof storageRoot !== "string" || !path.isAbsolute(storageRoot))
      throw new Error("Company storage roots must be absolute");
    const root = existsSync(storageRoot)
      ? realpathSync(storageRoot)
      : path.resolve(storageRoot);
    const canonical = process.platform === "win32" ? root.toLowerCase() : root;
    for (const other of roots)
      if (
        canonical === other ||
        canonical.startsWith(other + path.sep) ||
        other.startsWith(canonical + path.sep)
      )
        throw new Error(
          "Company storage roots must be separate and non-nested"
        );
    roots.push(canonical);
    if (
      !env ||
      typeof env !== "object" ||
      Array.isArray(env) ||
      Object.keys(env).some(k => !keys.has(k)) ||
      Object.values(env).some(v => typeof v !== "string")
    )
      throw new Error("Invalid company integration configuration");
    const appId = env.APP_ID ?? env.MANUS_PROJECT_ID;
    const sessionSecret = env.SESSION_SECRET ?? env.MANUS_JWT_SECRET;
    if (
      !appId ||
      !sessionSecret ||
      sessionSecret.length < 32 ||
      secrets.has(sessionSecret)
    )
      throw new Error(
        "Each company requires a unique session secret of at least 32 characters and an auth application ID"
      );
    secrets.add(sessionSecret);
    if (env.OIDC_ISSUER || env.OIDC_CLIENT_ID || env.OIDC_CLIENT_SECRET) {
      if (!env.OIDC_ISSUER || !env.OIDC_CLIENT_ID || !env.OIDC_CLIENT_SECRET)
        throw new Error(
          "Standards-based sign-in requires OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET together"
        );
      // The client secret authenticates this company to its provider; it must never double as the
      // key that signs this company's sessions.
      if (env.OIDC_CLIENT_SECRET === sessionSecret)
        throw new Error(
          "The sign-in client secret and the session secret must be different values"
        );
    }
    if (env.MANUS_API_KEY) {
      if (integrationKeys.has(env.MANUS_API_KEY))
        throw new Error(
          "Private integration credentials cannot be shared between companies"
        );
      integrationKeys.add(env.MANUS_API_KEY);
    }
    for (const k of [
      "OIDC_ISSUER",
      "MANUS_OAUTH_API_URL",
      "MANUS_OAUTH_PORTAL_URL",
      "MANUS_API_URL",
    ])
      if (env[k]) {
        let u: URL;
        try {
          u = new URL(env[k]);
        } catch {
          throw new Error("Invalid company service URL");
        }
        if (u.protocol !== "https:" || u.username || u.password)
          throw new Error(
            "Company services require HTTPS URLs without embedded credentials"
          );
      }
    return Object.freeze({
      id,
      hosts: Object.freeze([...names]) as unknown as string[],
      databaseUrl,
      storageRoot: root,
      env: Object.freeze({ ...env }),
    });
  });
}
let registry: { source: string; tenants: Tenant[] } | undefined;
const controlSource = () => !!process.env.CONTROL_DATABASE_URL?.trim();
/**
 * The company registry in force. With a control database it is whatever the registry loader last
 * installed (see tenantRegistry.ts); otherwise it is read once from the registry file.
 */
export function configuredTenants(): Tenant[] {
  if (!sharedHosting()) return [];
  if (process.env.LOCAL_MODE === "true")
    throw new Error("Shared hosting cannot enable local authentication");
  if (controlSource()) {
    if (registry?.source !== "control")
      throw new Error("The company registry has not been loaded yet");
    return [...registry.tenants];
  }
  const file = registryFile();
  if (registry?.source !== `file:${file}`)
    registry = { source: `file:${file}`, tenants: readRegistryFile(file) };
  return [...registry.tenants];
}
function registryFile() {
  const file = process.env.TENANTS_CONFIG_FILE;
  if (!file || !path.isAbsolute(file))
    throw new Error(
      "TENANTS_CONFIG_FILE must identify a private absolute registry path"
    );
  return file;
}
/** Reads and validates the registry file without installing it. */
export function readRegistryFile(file = registryFile()): Tenant[] {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("Company registry cannot be read as valid JSON");
  }
  return validateTenants(input);
}
/**
 * Swap the registry in one step. Callers validate first; a request already in flight keeps the
 * company object it started with, and the next request sees the new set.
 */
export function installTenants(source: "control" | "file", tenants: Tenant[]) {
  registry = {
    source: source === "control" ? "control" : `file:${registryFile()}`,
    tenants: [...tenants],
  };
}
export function tenantEnvironment(): NodeJS.ProcessEnv {
  return sharedHosting() ? requireTenant().env : process.env;
}
/** Select storage boundary, then authenticate membership inside it. Forwarded host is never trusted. */
export const tenantMiddleware: RequestHandler = (req, res, next) => {
  if (!sharedHosting()) return next();
  const raw = req.headers.host;
  if (!raw || !/^([a-z0-9.-]+)(:\d+)?$/i.test(raw)) {
    res.status(421).json({ error: "Unknown company host" });
    return;
  }
  const hostname = raw.replace(/:\d+$/, "").toLowerCase();
  const tenant = configuredTenants().find(t => t.hosts.includes(hostname));
  if (!tenant) {
    res.status(421).json({ error: "Unknown company host" });
    return;
  }
  const requestId = randomUUID();
  res.setHeader("X-Request-Id", requestId);
  res.once("finish", () => {
    if ([401, 403, 421].includes(res.statusCode))
      console.warn(
        JSON.stringify({
          event: "company_access_denied",
          tenantId: tenant.id,
          requestId,
          status: res.statusCode,
          method: req.method,
          path: req.path.slice(0, 160),
        })
      );
  });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Vary", "Host, Cookie, Authorization");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin) {
    let origin: URL;
    try {
      origin = new URL(req.headers.origin);
    } catch {
      res.status(403).json({ error: "Invalid origin" });
      return;
    }
    if (
      origin.protocol !== "https:" ||
      origin.host.toLowerCase() !== raw.toLowerCase()
    ) {
      res.status(403).json({ error: "Cross-company origin denied" });
      return;
    }
  }
  runWithTenant(tenant, () => next());
};
