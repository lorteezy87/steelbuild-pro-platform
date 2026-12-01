import { assertSeatAvailable } from "../billing/entitlements";
import { createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { db } from "../db";
import {
  tenantInvitations,
  tenantMembershipAudit,
  users,
  projects,
  securityRoles,
  roleAssignments,
  rolePrivileges,
} from "../../drizzle/schema";
import { requireTenant, sharedHosting } from "../tenancy";
import { invalidateRoleCache } from "../security/guard";
import { escapeHtml, sendMail } from "./mail";

export const INVITE_COOKIE = "__Host-keystone_invite";
export const INVITE_ROLES = [
  "project_manager",
  "superintendent",
  "foreman",
  "reviewer",
  "viewer",
] as const;
export const hashInvite = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const invalid = () =>
  new TRPCError({
    code: "BAD_REQUEST",
    message: "Invitation is invalid, expired, or already used",
  });
export function requireInvitations() {
  if (!sharedHosting())
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Invitations require a provisioned shared-hosting company",
    });
  return requireTenant();
}
export async function checkInvite(token: string) {
  requireInvitations();
  if (!/^[a-f0-9]{64}$/.test(token)) throw invalid();
  const [invite] = await (
    await db()
  )
    .select()
    .from(tenantInvitations)
    .where(eq(tenantInvitations.tokenHash, hashInvite(token)));
  if (!invite || invite.status !== "pending" || invite.expiresAt <= new Date())
    throw invalid();
  return invite;
}
export async function createInvite(
  actorId: number,
  input: {
    email: string;
    roleKey: (typeof INVITE_ROLES)[number];
    projectId: number;
    expiresInDays: number;
  }
) {
  const tenant = requireInvitations(),
    d = await db(),
    token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + input.expiresInDays * 86400000);
  const id = await d.transaction(async tx => {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, input.projectId))
      .for("update");
    if (!project)
      throw new TRPCError({ code: "NOT_FOUND", message: "Job not found" });
    const [{ id }] = await tx
      .insert(tenantInvitations)
      .values({
        ...input,
        tokenHash: hashInvite(token),
        expiresAt,
        createdBy: actorId,
      })
      .$returningId();
    await tx.insert(tenantMembershipAudit).values({
      tenantId: tenant.id,
      operatorName: `user:${actorId}`,
      action: "invite_create",
      openId: "pending",
      reason: `Invitation ${id}`,
      verificationReference: "Admin copy-link invitation",
      afterState: {
        id,
        roleKey: input.roleKey,
        projectId: input.projectId,
        email: input.email,
      },
    });
    return id;
  });
  return { id, joinPath: `/join#token=${token}`, expiresAt };
}
/** OAuth identity is evidence only: this never creates a user or session. */
export async function claimInvite(
  token: string,
  identity: { openId: string; name?: string | null; email?: string | null }
) {
  const tenant = requireInvitations();
  if (
    !/^[a-f0-9]{64}$/.test(token) ||
    !identity.openId ||
    identity.openId.length > 64
  )
    throw invalid();
  return (await db()).transaction(async tx => {
    const [invite] = await tx
      .select()
      .from(tenantInvitations)
      .where(eq(tenantInvitations.tokenHash, hashInvite(token)))
      .for("update");
    if (
      !invite ||
      invite.status !== "pending" ||
      invite.expiresAt <= new Date()
    )
      throw invalid();
    const evidence = {
      claimedOpenId: identity.openId,
      claimedName: identity.name?.slice(0, 255) || null,
      claimedEmail: identity.email?.slice(0, 320) || null,
    };
    await tx
      .update(tenantInvitations)
      .set({ ...evidence, status: "claimed", claimedAt: new Date() })
      .where(eq(tenantInvitations.id, invite.id));
    await tx.insert(tenantMembershipAudit).values({
      tenantId: tenant.id,
      operatorName: "oauth-claim",
      action: "invite_claim",
      openId: identity.openId,
      reason: `Invitation ${invite.id}`,
      verificationReference: "OAuth stable identity; email NOT verified",
      afterState: evidence,
    });
    return { id: invite.id };
  });
}
export async function approveInvite(
  actorId: number,
  id: number,
  confirmedOpenId: string
) {
  const tenant = requireInvitations();
  const result = await (
    await db()
  ).transaction(async tx => {
    const [invite] = await tx
      .select()
      .from(tenantInvitations)
      .where(eq(tenantInvitations.id, id))
      .for("update");
    if (
      !invite ||
      invite.status !== "claimed" ||
      invite.expiresAt <= new Date() ||
      !invite.claimedOpenId ||
      invite.claimedOpenId !== confirmedOpenId
    )
      throw invalid();
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, invite.projectId))
      .for("update");
    if (!project)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Invited job no longer exists",
      });
    const [existing] = await tx
      .select()
      .from(users)
      .where(eq(users.openId, invite.claimedOpenId));
    if (existing)
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "This identity already has a membership. Manage its roles in Users.",
      });
    if (invite.roleKey === "reviewer") {
      await tx
        .insert(securityRoles)
        .values({
          key: "reviewer",
          name: "Daily Report Reviewer",
          description: "Review daily reports on assigned jobs",
          isSystem: true,
        })
        .onDuplicateKeyUpdate({ set: { key: "reviewer" } });
      const [reviewer] = await tx
        .select()
        .from(securityRoles)
        .where(eq(securityRoles.key, "reviewer"));
      const existingPrivs = await tx
        .select()
        .from(rolePrivileges)
        .where(eq(rolePrivileges.roleId, reviewer.id));
      if (!existingPrivs.length)
        await tx.insert(rolePrivileges).values(
          ["project.view", "dailyreport.approve", "log.view"].map(
            privilege => ({
              roleId: reviewer.id,
              privilege,
              effect: "grant" as const,
            })
          )
        );
    }
    const [role] = await tx
      .select()
      .from(securityRoles)
      .where(eq(securityRoles.key, invite.roleKey));
    if (!role)
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Role preset unavailable",
      });
    // A foreman's preset fits inside Team Member access, so a crew lead joins on a field sign-in
    // and does not use a paid seat. Every other preset needs full access.
    const accessType = invite.roleKey === "foreman" ? "team_member" : "full";
    await assertSeatAvailable(
      tx,
      undefined,
      accessType === "full" ? "office" : "field"
    );
    const [{ id: userId }] = await tx
      .insert(users)
      .values({
        openId: invite.claimedOpenId,
        name: invite.claimedName,
        email: invite.claimedEmail,
        loginMethod: "oauth",
        role: "user",
        accessType,
        isActive: true,
      })
      .$returningId();
    await tx.insert(roleAssignments).values({
      userId,
      roleId: role.id,
      scopeType: "project",
      scopeId: invite.projectId,
    });
    await tx
      .update(tenantInvitations)
      .set({ status: "approved", approvedBy: actorId, approvedAt: new Date() })
      .where(eq(tenantInvitations.id, id));
    await tx.insert(tenantMembershipAudit).values({
      tenantId: tenant.id,
      operatorName: `user:${actorId}`,
      action: "invite_approve",
      openId: invite.claimedOpenId,
      reason: `Invitation ${id}`,
      verificationReference:
        "Administrator explicitly confirmed claimed stable provider identity",
      afterState: {
        userId,
        roleKey: invite.roleKey,
        projectId: invite.projectId,
      },
    });
    return { userId };
  });
  invalidateRoleCache();
  return result;
}
export async function revokeInvite(actorId: number, id: number) {
  const tenant = requireInvitations();
  return (await db()).transaction(async tx => {
    const [invite] = await tx
      .select()
      .from(tenantInvitations)
      .where(eq(tenantInvitations.id, id))
      .for("update");
    if (!invite || !["pending", "claimed"].includes(invite.status))
      throw invalid();
    await tx
      .update(tenantInvitations)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(eq(tenantInvitations.id, id));
    await tx.insert(tenantMembershipAudit).values({
      tenantId: tenant.id,
      operatorName: `user:${actorId}`,
      action: "invite_revoke",
      openId: invite.claimedOpenId || "pending",
      reason: `Invitation ${id}`,
      verificationReference: "Administrator revoked unapproved invitation",
    });
    return { ok: true };
  });
}

/**
 * Email the join link to the invited address. The link is the same one the administrator sees, built
 * on this company's own registered hostname. Delivery is a convenience: a failure never undoes the
 * invitation, and the administrator can still copy the link. Access is unchanged either way, because
 * the invited person must sign in and an administrator must still approve the claim.
 */
export async function emailInvite(input: {
  host: string | undefined;
  email: string;
  joinPath: string;
  expiresAt: Date;
  companyName?: string | null;
}): Promise<boolean> {
  const tenant = requireInvitations();
  const host = String(input.host ?? "").toLowerCase();
  if (!tenant.hosts.includes(host.replace(/:\d+$/, ""))) return false;
  const link = `https://${host}${input.joinPath}`;
  const company = input.companyName?.trim() || "a company";
  const expires = input.expiresAt.toISOString().slice(0, 10);
  try {
    return await sendMail({
      to: input.email,
      subject: `You have been invited to ${company} on SteelBuild Pro`,
      text: [
        `You have been invited to join ${company} on SteelBuild Pro.`,
        "",
        `Open this link to accept: ${link}`,
        "",
        `The link can be used once and expires on ${expires}. After you sign in, an administrator approves your access.`,
        "If you were not expecting this, you can ignore this email.",
      ].join("\n"),
      html: `<p>You have been invited to join <strong>${escapeHtml(company)}</strong> on SteelBuild Pro.</p><p><a href="${escapeHtml(link)}">Accept the invitation</a></p><p>The link can be used once and expires on ${expires}. After you sign in, an administrator approves your access.</p><p>If you were not expecting this, you can ignore this email.</p>`,
    });
  } catch (error) {
    // The provider's message can echo the recipient; log the kind of failure only.
    console.error(
      "[mail] invitation email failed:",
      (error as { code?: string }).code ?? "send error"
    );
    return false;
  }
}
