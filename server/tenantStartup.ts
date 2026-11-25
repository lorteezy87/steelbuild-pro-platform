import mysql from "mysql2/promise";
import { mkdir, realpath } from "node:fs/promises";
import {
  configuredTenants,
  sharedHosting,
  validateTenants,
  type Tenant,
} from "./tenancy";

/** Reject broad credentials before any company can receive traffic. Do not log grants or URLs. */
export function assertTenantGrants(grants: string[], tenant: Tenant) {
  const schema = new URL(tenant.databaseUrl).pathname.slice(1);
  if (!/^[A-Za-z0-9]+$/.test(schema))
    throw new Error("Company schema must not contain database grant wildcards");
  if (!grants.length)
    throw new Error("Company database grants could not be verified");
  for (const grant of grants) {
    if (/WITH GRANT OPTION/i.test(grant))
      throw new Error("Company database account cannot delegate privileges");
    if (/^GRANT USAGE ON \*\.\* TO /i.test(grant)) continue;
    const match = /^GRANT .+ ON `([^`]+)`\.\* TO /i.exec(grant);
    if (!match || match[1] !== schema)
      throw new Error(
        "Company database account has permissions outside its schema"
      );
  }
}
/**
 * Proves one company's database is what the registry says: reachable, the expected schema, an
 * account limited to that schema, and migrated. Returns keys that identify the real schema and
 * account so the caller can detect two companies resolving to the same place.
 */
export async function verifyTenantDatabase(tenant: Tenant) {
  const connection = await mysql.createConnection(tenant.databaseUrl);
  try {
    const [rows] = await connection.query<mysql.RowDataPacket[]>(
      "SHOW GRANTS FOR CURRENT_USER()"
    );
    assertTenantGrants(
      rows.map(row => String(Object.values(row)[0])),
      tenant
    );
    const [db] = await connection.query<mysql.RowDataPacket[]>(
      "SELECT DATABASE() selectedDatabase, @@server_uuid serverId, CURRENT_USER() account"
    );
    if (
      db[0]?.selectedDatabase !== new URL(tenant.databaseUrl).pathname.slice(1)
    )
      throw new Error("Unexpected company database");
    for (const table of [
      "tenant_membership_audit",
      "model_workspace_pieces",
      "model_workspace_events",
      "model_workspace_receipts",
      "tenant_invitations",
      "report_schedule_runs",
      "report_schedule_receipts",
    ])
      await connection.query(`SELECT id FROM ${table} LIMIT 0`);
    await connection.query(
      "SELECT claimToken,leaseExpiresAt,claimedAt FROM webhook_deliveries LIMIT 0"
    );
    await connection.query(
      "SELECT recomputeAttempts,recomputeFailedAt,recomputeNextAttemptAt FROM daily_report_postings LIMIT 0"
    );
    return {
      schemaKey: `${db[0].serverId}/${String(db[0].selectedDatabase).toLowerCase()}`,
      accountKey: `${db[0].serverId}/${db[0].account}`,
    };
  } finally {
    await connection.end();
  }
}
export async function validateSharedHostingStartup() {
  if (!sharedHosting()) return;
  if (process.env.NODE_ENV === "development")
    throw new Error(
      "Shared hosting requires a built application, not the Vite development server"
    );
  const tenants = configuredTenants();
  const canonical: Tenant[] = [];
  const actualSchemas = new Set<string>(),
    actualAccounts = new Set<string>();
  for (const tenant of tenants) {
    await mkdir(tenant.storageRoot, { recursive: true, mode: 0o700 });
    canonical.push({
      ...tenant,
      storageRoot: await realpath(tenant.storageRoot),
    });
    const { schemaKey, accountKey } = await verifyTenantDatabase(tenant);
    if (actualSchemas.has(schemaKey) || actualAccounts.has(accountKey))
      throw new Error(
        "Company database aliases resolve to a shared schema or account"
      );
    actualSchemas.add(schemaKey);
    actualAccounts.add(accountKey);
  }
  // A control-plane server may start before its first company signs up.
  if (canonical.length) validateTenants(canonical);
}
