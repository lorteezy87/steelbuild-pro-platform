import { sharedHosting } from "../tenancy";
import { tenantStateKey } from "../tenantState";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray } from "drizzle-orm";
import type { AccessType, Privilege } from "@shared/domain";
import {
  projects,
  roleAssignments,
  rolePrivileges,
  securityRoles,
  settings,
  taskAssignments,
  tasks,
  type User,
} from "../../drizzle/schema";
import { db } from "../db";
import {
  can,
  effectivePrivileges,
  visibleProjectIds,
  type RoleDef,
  type SecurityData,
} from "./access";

type RoleCache = {
  at: number;
  roles: Map<number, RoleDef>;
  pm: number | null;
  assignee: number | null;
};
const roleCaches = new Map<string, RoleCache>();
const ROLE_TTL_MS = 30_000;

export function invalidateRoleCache() {
  roleCaches.delete(tenantStateKey());
}

async function loadRoles(): Promise<RoleCache> {
  const key = tenantStateKey();
  // Shared replicas cannot invalidate each other's process memory. Read committed roles per request.
  const cacheable = !sharedHosting();
  const roleCache = cacheable ? roleCaches.get(key) : undefined;
  if (roleCache && Date.now() - roleCache.at < ROLE_TTL_MS) return roleCache;
  const d = await db();
  const roleRows = await d.select().from(securityRoles);
  const privRows = await d.select().from(rolePrivileges);
  const roles = new Map<number, RoleDef>();
  for (const r of roleRows)
    roles.set(r.id, { id: r.id, key: r.key, privileges: new Map() });
  for (const p of privRows)
    roles
      .get(p.roleId)
      ?.privileges.set(p.privilege, p.effect === "deny" ? "deny" : "grant");

  const autoRow = await d
    .select()
    .from(settings)
    .where(eq(settings.key, "autoRoles"))
    .limit(1);
  const auto = (autoRow[0]?.value ?? {
    pm: "project_manager",
    assignee: "assignee",
  }) as {
    pm?: string;
    assignee?: string;
  };
  const byKey = (k?: string) => roleRows.find(r => r.key === k)?.id ?? null;
  const result = {
    at: Date.now(),
    roles,
    pm: byKey(auto.pm),
    assignee: byKey(auto.assignee),
  };
  if (cacheable) roleCaches.set(key, result);
  return result;
}

/**
 * Everything needed to decide what `user` may do.
 *
 * With no `scope` it covers every job, which a list across jobs needs. With `scope` it reads only
 * that one job (or no job at all for `null`), so a check on a single job costs the same however many
 * jobs the company has. A scoped result answers questions about its own job and about company-wide
 * privileges; asked about any other job it knows nothing and so allows nothing.
 */
export async function loadSecurity(
  user: User,
  scope?: number | null
): Promise<SecurityData> {
  const d = await db();
  const rc = await loadRoles();
  const projectColumns = {
    id: projects.id,
    workspaceId: projects.workspaceId,
    managerId: projects.managerId,
  };
  const [assignRows, projRows, mine] = await Promise.all([
    d.select().from(roleAssignments).where(eq(roleAssignments.userId, user.id)),
    scope === undefined
      ? d.select(projectColumns).from(projects)
      : scope === null
        ? []
        : d.select(projectColumns).from(projects).where(eq(projects.id, scope)),
    scope === null
      ? []
      : d
          .select({ projectId: tasks.projectId })
          .from(taskAssignments)
          .innerJoin(tasks, eq(tasks.id, taskAssignments.taskId))
          .where(
            scope === undefined
              ? eq(taskAssignments.userId, user.id)
              : and(
                  eq(taskAssignments.userId, user.id),
                  eq(tasks.projectId, scope)
                )
          )
          // One row is enough to know the person is assigned on the job.
          .limit(scope === undefined ? 1_000_000 : 1),
  ]);
  return {
    userId: user.id,
    isAdmin: user.role === "admin",
    accessType: (user.accessType as AccessType) ?? "team_member",
    roles: rc.roles,
    assignments: assignRows.map(a => ({
      roleId: a.roleId,
      scopeType: a.scopeType,
      scopeId: a.scopeId,
    })),
    pmProjectIds: new Set(
      projRows.filter(p => p.managerId === user.id).map(p => p.id)
    ),
    assigneeProjectIds: new Set(mine.map(m => m.projectId)),
    projectWorkspace: new Map(projRows.map(p => [p.id, p.workspaceId])),
    autoRoleIds: { pm: rc.pm, assignee: rc.assignee },
  };
}

/* ------------------------------------------------------------------ */
/* Per-request memo                                                    */
/* ------------------------------------------------------------------ */

type Ctx = {
  user: User;
  req: object;
  sec?: Promise<SecurityData>;
  secScoped?: Map<number | null, Promise<SecurityData>>;
};

/** Security across every job. Use it for lists that span jobs; a check on one job uses secFor. */
export function sec(ctx: Ctx): Promise<SecurityData> {
  if (!ctx.sec) ctx.sec = loadSecurity(ctx.user);
  return ctx.sec;
}

/**
 * Security for one job (or for company-wide privileges only, with `null`). Reads that job alone.
 * If the request has already loaded every job, that is reused. Never use the result to ask about
 * a different job: it would answer "no".
 */
export function secFor(
  ctx: Ctx,
  projectId: number | null
): Promise<SecurityData> {
  if (ctx.sec) return ctx.sec;
  const scoped = (ctx.secScoped ??= new Map());
  let loaded = scoped.get(projectId);
  if (!loaded) {
    loaded = loadSecurity(ctx.user, projectId);
    scoped.set(projectId, loaded);
  }
  return loaded;
}

/** Drop cached security after changes that affect it within the same request. */
export function resetSec(ctx: Ctx) {
  ctx.sec = undefined;
  ctx.secScoped = undefined;
}

export async function requirePriv(
  ctx: Ctx,
  privilege: Privilege,
  projectId: number | null = null
) {
  const s = await secFor(ctx, projectId);
  if (!can(s, privilege, projectId)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Missing privilege: ${privilege}`,
    });
  }
}

export async function hasPriv(
  ctx: Ctx,
  privilege: Privilege,
  projectId: number | null = null
) {
  return can(await secFor(ctx, projectId), privilege, projectId);
}

export async function projectPrivs(ctx: Ctx, projectId: number) {
  return Array.from(
    effectivePrivileges(await secFor(ctx, projectId), projectId)
  );
}

export async function visibleProjects(ctx: Ctx): Promise<number[]> {
  return visibleProjectIds(await sec(ctx));
}

export function requireAdmin(ctx: Ctx) {
  if (ctx.user.role !== "admin")
    throw new TRPCError({ code: "FORBIDDEN", message: "Administrator only" });
}

export async function projectsForUserIds(ids: number[]) {
  if (!ids.length) return [];
  const d = await db();
  return d.select().from(projects).where(inArray(projects.id, ids));
}

/* ------------------------------------------------------------------ */
/* Module access by license tier                                       */
/* ------------------------------------------------------------------ */

/**
 * Job modules outside of Logs (schedule/tasks, deliveries, daily reports, baselines,
 * documents, financials, reports on those sources) are not available to the
 * "Logs only" (app_only), Timesheet-only and Passive tiers, regardless of roles.
 * project.view remains the prerequisite for log access on a job.
 */
export function hasJobModuleAccess(
  s: Pick<SecurityData, "isAdmin" | "accessType">
): boolean {
  return s.isAdmin || s.accessType === "full" || s.accessType === "team_member";
}

/**
 * Throws FORBIDDEN unless the caller's tier includes non-log job modules AND holds `privilege` on the job.
 * Returns the caller's security for this job; for a question about another job, load `sec(ctx)`.
 */
export async function requireJobModule(
  ctx: Ctx,
  projectId: number,
  privilege: Privilege = "project.view"
) {
  const s = await secFor(ctx, projectId);
  if (!hasJobModuleAccess(s)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Your access type only includes Logs and Timesheets",
    });
  }
  if (!can(s, privilege, projectId)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Missing privilege: ${privilege}`,
    });
  }
  // Scoped to this job: good for further questions about this job only.
  return s;
}

/** True when the caller may see dollar amounts on this job. */
export async function canSeeFinancials(ctx: Ctx, projectId: number) {
  return can(await secFor(ctx, projectId), "project.financials", projectId);
}

/** Memoised per-job financial check for masking lists that span jobs. */
export function financialChecker(
  s: SecurityData
): (projectId: number | null | undefined) => boolean {
  const cache = new Map<number, boolean>();
  return pid => {
    if (s.isAdmin) return true;
    if (pid == null) return false;
    if (!cache.has(pid))
      cache.set(pid, effectivePrivileges(s, pid).has("project.financials"));
    return cache.get(pid)!;
  };
}
