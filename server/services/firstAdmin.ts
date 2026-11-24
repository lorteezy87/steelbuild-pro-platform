import { sql } from "drizzle-orm";
import { db } from "../db";
import { requireTenant, sharedHosting } from "../tenancy";

/**
 * First-administrator claim for a company created by the hosted bootstrap.
 *
 * A new company has no members, and membership is otherwise never created by signing in. The operator
 * names one address in BOOTSTRAP_ADMIN_EMAIL; the first person who signs in through the company's
 * provider with that address, marked verified by the provider, becomes the administrator. It works
 * once: as soon as the company has any administrator, the setting does nothing.
 *
 * This is the only place an email address grants access, and only because (a) the operator chose the
 * address, (b) the provider vouches that the person controls it, and (c) the company is still empty.
 */
export async function claimFirstAdmin(identity: {
  openId: string;
  name: string | null;
  verifiedEmail?: string | null;
}): Promise<boolean> {
  if (!sharedHosting()) return false;
  const tenant = requireTenant();
  const expected = tenant.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const email = identity.verifiedEmail?.trim().toLowerCase();
  if (!expected || !email || email !== expected) return false;
  const d = await db();
  // One statement, so two simultaneous sign-ins cannot both pass the "no administrator yet" check
  // and then both insert.
  const [result] = await d.execute(sql`
    INSERT INTO users (openId, name, email, loginMethod, role, accessType, isActive)
    SELECT ${identity.openId}, ${identity.name}, ${email}, 'oidc', 'admin', 'full', true
    FROM DUAL
    WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
  `);
  if ((result as { affectedRows?: number }).affectedRows !== 1) return false;
  await d.execute(sql`
    INSERT INTO tenant_membership_audit
      (tenantId, operatorName, action, openId, reason, verificationReference, beforeState, afterState)
    VALUES (
      ${tenant.id}, 'hosted-bootstrap', 'grant', ${identity.openId},
      'First administrator claimed at sign-in',
      'Provider-verified email matching BOOTSTRAP_ADMIN_EMAIL',
      NULL,
      ${JSON.stringify({ role: "admin", accessType: "full", isActive: true })}
    )
  `);
  console.log(
    `[bootstrap] first administrator claimed for company "${tenant.id}"`
  );
  return true;
}
