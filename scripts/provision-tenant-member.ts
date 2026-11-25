import { loadTenantRegistry } from "../server/tenantRegistry";
import "dotenv/config";
import { createConnection } from "mysql2/promise";
import { configuredTenants, sharedHosting } from "../server/tenancy";

// Offline operator-only command. Never expose this through HTTP or a tenant admin UI.
const args = process.argv.slice(2);
const opt = (key: string) => {
  const i = args.indexOf(`--${key}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const action = opt("action") ?? "",
  tenantId = opt("tenant"),
  openId = opt("open-id");
const operator = opt("operator"),
  reason = opt("reason"),
  verification = opt("verification");
const role = opt("role") ?? "user";
if (
  !sharedHosting() ||
  !["grant", "revoke"].includes(action ?? "") ||
  !tenantId ||
  !openId ||
  openId.length > 64 ||
  /^(local:|desktop:|cron_)/.test(openId) ||
  !operator ||
  !reason ||
  !verification ||
  !["user", "admin"].includes(role)
) {
  throw new Error(
    "Usage: SHARED_HOSTING=true npx tsx scripts/provision-tenant-member.ts --action grant|revoke --tenant ID --open-id VERIFIED_PROVIDER_ID --operator NAME --reason TEXT --verification IDENTITY_VERIFICATION_REFERENCE [--role user|admin] [--name NAME] [--email DISPLAY_EMAIL]"
  );
}
// With a control database the registry is loaded from it; with a registry file this is a no-op read.
await loadTenantRegistry();
const tenant = configuredTenants().find(t => t.id === tenantId);
if (!tenant) throw new Error("Unknown configured tenant");
const connection = await createConnection(tenant.databaseUrl);
try {
  await connection.beginTransaction();
  const [before] = await connection.execute<any[]>(
    "SELECT id,openId,role,accessType,isActive FROM users WHERE openId=? FOR UPDATE",
    [openId]
  );
  if (action === "revoke") {
    if (!before.length) throw new Error("Membership does not exist");
    await connection.execute("UPDATE users SET isActive=false WHERE openId=?", [
      openId,
    ]);
    await connection.execute("DELETE FROM api_tokens WHERE userId=?", [
      before[0].id,
    ]);
  } else {
    await connection.execute(
      `INSERT INTO users (openId,name,email,role,accessType,isActive)
      VALUES (?,?,?,?,?,true) ON DUPLICATE KEY UPDATE role=VALUES(role),accessType=VALUES(accessType),isActive=true`,
      [
        openId,
        opt("name") ?? null,
        opt("email") ?? null,
        role,
        role === "admin" ? "full" : "team_member",
      ]
    );
  }
  const [after] = await connection.execute<any[]>(
    "SELECT id,openId,role,accessType,isActive FROM users WHERE openId=?",
    [openId]
  );
  await connection.execute(
    `INSERT INTO tenant_membership_audit
    (tenantId,operatorName,action,openId,reason,verificationReference,beforeState,afterState) VALUES (?,?,?,?,?,?,?,?)`,
    [
      tenant.id,
      operator,
      action,
      openId,
      reason,
      verification,
      JSON.stringify(before[0] ?? null),
      JSON.stringify(after[0]),
    ]
  );
  await connection.commit();
  console.log(
    JSON.stringify({ tenant: tenant.id, action, openId, audited: true })
  );
} catch (error) {
  await connection.rollback();
  throw error;
} finally {
  await connection.end();
}
