import { asc, eq } from "drizzle-orm";
import { GLOBAL_PRIVILEGES, type GlobalPrivilege } from "@shared/domain";
import {
  calendars,
  companies,
  contacts,
  crewMembers,
  crews,
  equipment,
  expenseCodes,
  jobRoles,
  notifications,
  timeCodes,
  users,
  wfApps,
  workspaces,
} from "../../drizzle/schema";
import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { sharedHosting } from "../tenancy";
import { getSetting } from "../bootstrap";
import { db } from "../db";
import { can } from "../security/access";
import { financialChecker, hasJobModuleAccess, sec } from "../security/guard";
import { orgToday } from "../services/calendars";
import { keepsCerts } from "./safety";
import { and, sql } from "drizzle-orm";
import type { TrpcContext } from "../_core/context";

/** Lazy import avoids a circular module dependency with server/routers.ts. */
function appRouterCaller(ctx: TrpcContext) {
  return {
    time: {
      approvals: async (i: { state: "submitted" }) =>
        (await import("./time")).timeRouter.createCaller(ctx).approvals(i),
    },
    expenses: {
      approvals: async () =>
        (await import("./expenses")).expensesRouter
          .createCaller(ctx)
          .approvals(),
    },
    daily: {
      pending: async () =>
        (await import("./dailyReports")).dailyReportsRouter
          .createCaller(ctx)
          .pending(),
    },
    agents: {
      home: async () =>
        (await import("./agents")).agentsRouter.createCaller(ctx).home(),
    },
  };
}

export type OrgSettings = {
  name: string;
  timezone: string;
  deliveryLeadDays: number;
  currency: string;
  timeLockedThrough?: string | null;
};

export const refRouter = router({
  /** Everything the client needs for pickers, labels and navigation. */
  all: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const s = await sec(ctx);
    const [
      u,
      jr,
      co,
      ct,
      eq_,
      tc,
      ec,
      ws,
      cal,
      apps,
      org,
      projectTypes,
      today,
    ] = await Promise.all([
      d
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          accessType: users.accessType,
          jobRoleId: users.jobRoleId,
          isActive: users.isActive,
          title: users.title,
          supervisorId: users.supervisorId,
          role: users.role,
        })
        .from(users)
        .orderBy(asc(users.name)),
      d.select().from(jobRoles).orderBy(asc(jobRoles.name)),
      d.select().from(companies).orderBy(asc(companies.name)),
      d.select().from(contacts).orderBy(asc(contacts.name)),
      d.select().from(equipment).orderBy(asc(equipment.name)),
      d.select().from(timeCodes),
      d.select().from(expenseCodes),
      d.select().from(workspaces).orderBy(asc(workspaces.name)),
      d.select().from(calendars),
      d
        .select()
        .from(wfApps)
        .where(eq(wfApps.isActive, true))
        .orderBy(asc(wfApps.sortOrder)),
      getSetting<OrgSettings>("org", {
        name: "SteelBuild Pro",
        timezone: "America/Phoenix",
        deliveryLeadDays: 2,
        currency: "USD",
      }),
      getSetting<string[]>("projectTypes", []),
      orgToday(),
    ]);
    // Crews are small reference lists (a crew and its members) used by the assign picker.
    const [crewRows, crewMemberRows] = await Promise.all([
      d.select().from(crews).orderBy(asc(crews.name)),
      d.select().from(crewMembers),
    ]);
    const globalPrivs = (
      Object.keys(GLOBAL_PRIVILEGES) as GlobalPrivilege[]
    ).filter(p => can(s, p, null));
    const canSeeRates =
      s.isAdmin ||
      Array.from(s.projectWorkspace.keys()).some(financialChecker(s));
    return {
      me: {
        id: ctx.user.id,
        name: ctx.user.name,
        email: ctx.user.email,
        isAdmin: ctx.user.role === "admin",
        accessType: ctx.user.accessType,
        globalPrivs,
        managesProjects: s.pmProjectIds.size > 0,
        /** May enter crew hours: holds time approval on at least one job. */
        entersCrewHours:
          hasJobModuleAccess(s) &&
          Array.from(s.projectWorkspace.keys()).some(id =>
            can(s, "time.approve", id)
          ),
        /** Approves something (time, expenses or daily reports) on at least one job: shows Approvals. */
        approves:
          hasJobModuleAccess(s) &&
          (s.isAdmin ||
            Array.from(s.projectWorkspace.keys()).some(
              id =>
                can(s, "time.approve", id) ||
                can(s, "expense.approve", id) ||
                can(s, "dailyreport.approve", id)
            )),
        /** Records and sees the crew's certification cards (server/routers/safety.ts). */
        keepsCerts: keepsCerts(s),
        /** May open the manpower look-ahead. */
        plansManpower:
          hasJobModuleAccess(s) &&
          (s.isAdmin ||
            can(s, "resource.view", null) ||
            s.pmProjectIds.size > 0),
      },
      users: u,
      jobRoles: jr.map(r => ({
        ...r,
        costRate: canSeeRates ? r.costRate : null,
        billRate: canSeeRates ? r.billRate : null,
      })),
      companies: co.map(c => ({
        ...c,
        contacts: ct.filter(x => x.companyId === c.id),
      })),
      equipment: eq_.map(e => ({
        ...e,
        hourlyRate: canSeeRates ? e.hourlyRate : null,
        standbyRate: canSeeRates ? e.standbyRate : null,
        dailyRate: canSeeRates ? e.dailyRate : null,
        weeklyRate: canSeeRates ? e.weeklyRate : null,
        monthlyRate: canSeeRates ? e.monthlyRate : null,
      })),
      crews: crewRows.map(c => ({
        id: c.id,
        name: c.name,
        leadUserId: c.leadUserId,
        memberIds: crewMemberRows
          .filter(m => m.crewId === c.id)
          .map(m => m.userId),
      })),
      timeCodes: tc,
      expenseCodes: ec,
      workspaces: ws,
      calendars: cal,
      apps: apps.map(a => ({
        id: a.id,
        key: a.key,
        name: a.name,
        pluralName: a.pluralName,
        numberPrefix: a.numberPrefix,
        color: a.color,
        icon: a.icon,
        scope: a.scope,
        dueDateLabel: a.dueDateLabel,
        config: a.config,
      })),
      org,
      projectTypes,
      today,
    };
  }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const [r] = await d
      .select({ n: sql<number>`count(*)` })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, ctx.user.id),
          eq(notifications.isRead, false)
        )
      );
    return Number(r?.n ?? 0);
  }),

  /** Counts for the shell's Approvals badge (same scoping as the approval queues). */
  badges: protectedProcedure.query(async ({ ctx }) => {
    const caller = appRouterCaller(ctx);
    const [t, e, dr, ag] = await Promise.all([
      caller.time.approvals({ state: "submitted" }).catch(() => []),
      caller.expenses.approvals().catch(() => []),
      caller.daily.pending().catch(() => []),
      // Agent proposals waiting on this person: the first tab of Approvals.
      caller.agents
        .home()
        .then(h => h.needsYou.length)
        .catch(() => 0),
    ]);
    const time = t.filter(entry => entry.canDecide).length;
    return {
      time,
      expenses: e.length,
      daily: dr.length,
      agents: ag,
      total: time + e.length + dr.length + ag,
    };
  }),

  orgName: publicProcedure.query(async ({ ctx }) => {
    if (sharedHosting() && !ctx.user) return "SteelBuild Pro";
    const org = await getSetting<OrgSettings | null>("org", null);
    return org?.name ?? "SteelBuild Pro";
  }),
});
