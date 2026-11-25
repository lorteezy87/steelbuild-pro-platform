import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import {
  controlEnabled,
  listServedCompanies,
  type CompanyAccount,
} from "./control/store";
import { closeTenantDatabase } from "./db";
import {
  configuredTenants,
  installTenants,
  readRegistryFile,
  sharedHosting,
  validateTenants,
  type Tenant,
} from "./tenancy";
import { verifyTenantDatabase } from "./tenantStartup";

/**
 * Loads the company registry and keeps it current without a restart.
 *
 * With a control database the registry is read from it at startup, again right after this process
 * changes it (a signup, a billing event), and on a timer so other replicas and operator edits are
 * picked up. Without a control database the registry file is re-read on the same timer.
 *
 * A reload that fails (database down, an entry that does not validate) leaves the registry that is
 * already serving traffic in place. A newly added company is only admitted after its database
 * passes the same checks every company passes at startup.
 */
let accounts = new Map<string, CompanyAccount>();
let fingerprint = "";
let reloading: Promise<ReloadResult> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

export type ReloadResult = {
  changed: boolean;
  added: string[];
  removed: string[];
  rejected: string[];
};

/** Billing and entitlement state for a company, or undefined when no control database is in use. */
export const companyAccount = (id: string) => accounts.get(id);
export const controlPlane = () => sharedHosting() && controlEnabled();

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function readSource(): Promise<{
  entries: unknown[];
  accounts: Map<string, CompanyAccount>;
}> {
  if (!controlEnabled())
    return { entries: readRegistryFile(), accounts: new Map() };
  const companies = await listServedCompanies();
  return {
    entries: companies.map(company => ({
      id: company.id,
      hosts: company.hosts,
      databaseUrl: company.config.databaseUrl,
      storageRoot: company.storageRoot,
      env: company.config.env,
    })),
    accounts: new Map(
      companies.map(company => {
        const {
          hosts: _hosts,
          storageRoot: _root,
          config: _config,
          ...rest
        } = company;
        return [company.id, Object.freeze(rest)];
      })
    ),
  };
}

async function reload(initial: boolean): Promise<ReloadResult> {
  const source = await readSource();
  const next = digest(source.entries);
  const result: ReloadResult = {
    changed: false,
    added: [],
    removed: [],
    rejected: [],
  };
  if (!initial && next === fingerprint) {
    // Same companies and settings; plan or subscription state may still have moved.
    accounts = source.accounts;
    return result;
  }
  let current: Tenant[] = [];
  try {
    current = initial ? [] : configuredTenants();
  } catch {
    current = [];
  }
  const before = new Map(current.map(tenant => [tenant.id, tenant]));
  let entries = source.entries as { id: string }[];
  if (!initial) {
    // Admit a new or re-pointed company only once its database checks out. The first load is
    // checked for every company by validateSharedHostingStartup, which stops the boot on failure.
    const admitted: { id: string }[] = [];
    for (const entry of entries) {
      const known = before.get(entry.id);
      if (known && digest(toEntry(known)) === digest(entry)) {
        admitted.push(entry);
        continue;
      }
      try {
        const [candidate] = validateTenants([entry]);
        await mkdir(candidate.storageRoot, { recursive: true, mode: 0o700 });
        await verifyTenantDatabase(candidate);
        admitted.push(entry);
      } catch (error) {
        result.rejected.push(entry.id);
        console.warn(
          JSON.stringify({
            event: "company_not_admitted",
            tenantId: entry.id,
            reason: error instanceof Error ? error.message : "check failed",
          })
        );
        // A known company whose new settings fail keeps running on its old ones.
        if (known) admitted.push(toEntry(known));
      }
    }
    entries = admitted;
  }
  const tenants = entries.length ? validateTenants(entries) : [];
  if (!controlEnabled() && !tenants.length)
    throw new Error("Company registry requires 1–500 entries");
  installTenants(controlEnabled() ? "control" : "file", tenants);
  accounts = source.accounts;
  // Remember the source as read, so a rejected entry is retried on the next pass, not skipped.
  fingerprint = result.rejected.length ? "" : next;
  const after = new Map(tenants.map(tenant => [tenant.id, tenant]));
  for (const [id, tenant] of before) {
    const now = after.get(id);
    if (!now) result.removed.push(id);
    if (!now || now.databaseUrl !== tenant.databaseUrl)
      await closeTenantDatabase(id).catch(() => undefined);
  }
  for (const id of after.keys()) if (!before.has(id)) result.added.push(id);
  result.changed = true;
  if (!initial && (result.added.length || result.removed.length))
    console.log(
      JSON.stringify({
        event: "company_registry_reloaded",
        added: result.added,
        removed: result.removed,
        companies: tenants.length,
      })
    );
  return result;
}

const toEntry = (tenant: Tenant) => ({
  id: tenant.id,
  hosts: [...tenant.hosts],
  databaseUrl: tenant.databaseUrl,
  storageRoot: tenant.storageRoot,
  env: { ...tenant.env },
});

/** First load at startup. Throws, so a server never starts on a registry it cannot read. */
export async function loadTenantRegistry() {
  if (!sharedHosting()) return;
  await reload(true);
}

/** Re-read the registry now. Concurrent callers share one pass. */
export function reloadTenants(): Promise<ReloadResult> {
  if (!sharedHosting())
    return Promise.resolve({
      changed: false,
      added: [],
      removed: [],
      rejected: [],
    });
  reloading ??= reload(false).finally(() => {
    reloading = undefined;
  });
  return reloading;
}

/** Background refresh. REGISTRY_RELOAD_SECONDS (default 30, minimum 5); 0 turns it off. */
export function startRegistryReload(onPass?: () => Promise<void> | void) {
  if (!sharedHosting() || timer) return;
  const configured = Number(process.env.REGISTRY_RELOAD_SECONDS ?? "30");
  if (!Number.isFinite(configured) || configured <= 0) return;
  timer = setInterval(
    () => {
      void reloadTenants()
        .then(() => onPass?.())
        .catch(error =>
          console.warn(
            JSON.stringify({
              event: "company_registry_reload_failed",
              reason: error instanceof Error ? error.message : "failed",
            })
          )
        );
    },
    Math.max(5, configured) * 1000
  );
  timer.unref();
}

export function stopRegistryReload() {
  if (timer) clearInterval(timer);
  timer = undefined;
}

/** Tests only. */
export function resetTenantRegistryState() {
  stopRegistryReload();
  accounts = new Map();
  fingerprint = "";
  reloading = undefined;
}
