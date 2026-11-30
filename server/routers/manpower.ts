import {
  and,
  asc,
  countDistinct,
  eq,
  gte,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  jobRoles,
  manpowerNeeds,
  manpowerOut,
  projects,
  timeEntries,
  users,
} from "../../drizzle/schema";
import {
  LOOKAHEAD_WEEKS,
  lookaheadDays,
  MAX_HEADCOUNT,
} from "../../shared/manpower";
import { protectedProcedure, router } from "../_core/trpc";
import { getSetting, setSetting } from "../bootstrap";
import { db } from "../db";
import {
  can,
  effectivePrivileges,
  type SecurityData,
} from "../security/access";
import { hasJobModuleAccess, sec } from "../security/guard";
import { getCalendar } from "../services/calendars";
import { bad, zDay, zId } from "./_util";

/**
 * Manpower look-ahead: three weeks, day by day.
 *
 * Available: active people in the register whose job role is one of the roles the company counts as
 * field manpower (a setting), less anyone marked out that day.
 * Required: what each job's manager says the job needs that day.
 * Remaining: available less everything required, company-wide. Negative is a shortage.
 *
 * See: anyone who may see resource workload, or manages a job. Plan a job's need: whoever may edit
 * that job. Mark a person out: anyone who may plan at least one job. Choose the roles: administrators.
 */
type ManpowerSetting = { roleIds: number[] };
const SETTING = "manpower";

function assertCanView(s: SecurityData) {
  if (!hasJobModuleAccess(s))
    bad("Your access type does not include manpower planning.");
  if (!s.isAdmin && !can(s, "resource.view", null) && !s.pmProjectIds.size)
    bad(
      "Manpower planning is open to project managers and people who may view resource workload."
    );
}
const visible = (s: SecurityData) =>
  Array.from(s.projectWorkspace.keys()).filter(id =>
    effectivePrivileges(s, id).has("project.view")
  );
const editableJobs = (s: SecurityData) =>
  new Set(
    Array.from(s.projectWorkspace.keys()).filter(id =>
      effectivePrivileges(s, id).has("project.edit")
    )
  );

async function poolOf(roleIds: number[]) {
  if (!roleIds.length) return [];
  const d = await db();
  return d
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      jobRoleId: users.jobRoleId,
    })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.jobRoleId, roleIds)))
    .orderBy(asc(users.name));
}

export const manpowerRouter = router({
  board: protectedProcedure
    .input(z.object({ start: zDay }))
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      assertCanView(s);
      const d = await db();
      const days = lookaheadDays(input.start, LOOKAHEAD_WEEKS);
      const first = days[0];
      const last = days[days.length - 1];
      const setting = await getSetting<ManpowerSetting>(SETTING, {
        roleIds: [],
      });
      const roles = await d
        .select({
          id: jobRoles.id,
          name: jobRoles.name,
          isActive: jobRoles.isActive,
        })
        .from(jobRoles)
        .orderBy(asc(jobRoles.name));
      const roleIds = (setting.roleIds ?? []).filter(id =>
        roles.some(r => r.id === id)
      );
      const pool = await poolOf(roleIds);
      const outs = pool.length
        ? await d
            .select({
              userId: manpowerOut.userId,
              day: manpowerOut.day,
              reason: manpowerOut.reason,
            })
            .from(manpowerOut)
            .where(
              and(
                gte(manpowerOut.day, first),
                lte(manpowerOut.day, last),
                inArray(
                  manpowerOut.userId,
                  pool.map(p => p.id)
                )
              )
            )
        : [];
      const needs = await d
        .select({
          projectId: manpowerNeeds.projectId,
          day: manpowerNeeds.day,
          headcount: manpowerNeeds.headcount,
        })
        .from(manpowerNeeds)
        .where(
          and(gte(manpowerNeeds.day, first), lte(manpowerNeeds.day, last))
        );
      const seen = new Set(visible(s));
      const canEdit = editableJobs(s);
      // What other managers' jobs need still comes off the same pool, so it is counted, per day,
      // without naming those jobs.
      const otherRequired: Record<string, number> = {};
      for (const need of needs)
        if (!seen.has(need.projectId))
          otherRequired[need.day] =
            (otherRequired[need.day] ?? 0) + need.headcount;
      const shown = needs.filter(n => seen.has(n.projectId));
      const planned = new Set(shown.map(n => n.projectId));
      const jobs = seen.size
        ? await d
            .select({
              id: projects.id,
              code: projects.code,
              name: projects.name,
              state: projects.state,
            })
            .from(projects)
            .where(inArray(projects.id, Array.from(seen)))
            .orderBy(asc(projects.code), asc(projects.name))
        : [];
      const listed = jobs.filter(
        j => j.state === "active" || planned.has(j.id)
      );
      // For days already worked: how many different people have hours on each job.
      const worked = listed.length
        ? await d
            .select({
              projectId: timeEntries.projectId,
              day: timeEntries.entryDate,
              people: countDistinct(timeEntries.userId),
            })
            .from(timeEntries)
            .where(
              and(
                gte(timeEntries.entryDate, first),
                lte(timeEntries.entryDate, last),
                inArray(
                  timeEntries.projectId,
                  listed.map(j => j.id)
                ),
                inArray(timeEntries.state, [
                  "submitted",
                  "approved",
                  "invoiced",
                ])
              )
            )
            .groupBy(timeEntries.projectId, timeEntries.entryDate)
        : [];
      const calendar = await getCalendar(null);
      return {
        days,
        workDays: days.map(day => calendar.isWorkDay(day)),
        roles: roles.map(r => ({ ...r, counted: roleIds.includes(r.id) })),
        pool: pool.map(p => ({
          id: p.id,
          name: p.name || p.email || `Person ${p.id}`,
          role: roles.find(r => r.id === p.jobRoleId)?.name ?? null,
        })),
        outs,
        projects: listed.map(j => ({
          id: j.id,
          code: j.code,
          name: j.name,
          open: j.state === "active",
          canEdit: canEdit.has(j.id) && j.state === "active",
        })),
        needs: shown,
        otherRequired,
        worked: worked.map(w => ({ ...w, people: Number(w.people) })),
        canConfigure: s.isAdmin,
        canMarkOut: s.isAdmin || canEdit.size > 0,
      };
    }),

  /** Set, change or clear what jobs need on given days. A blank or zero clears the day. */
  setNeeds: protectedProcedure
    .input(
      z.object({
        cells: z
          .array(
            z.object({
              projectId: zId,
              day: zDay,
              headcount: z.number().int().min(0).max(MAX_HEADCOUNT).nullable(),
            })
          )
          .min(1)
          .max(600),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const s = await sec(ctx);
      assertCanView(s);
      const canEdit = editableJobs(s);
      const d = await db();
      const ids = Array.from(new Set(input.cells.map(c => c.projectId)));
      const jobs = await d
        .select({ id: projects.id, state: projects.state, name: projects.name })
        .from(projects)
        .where(inArray(projects.id, ids));
      for (const id of ids) {
        const job = jobs.find(j => j.id === id);
        if (!job || !canEdit.has(id))
          bad("You may not plan manpower for one of these jobs.");
        if (job.state !== "active")
          bad(
            `${job.name} is not an active job, so its manpower cannot be planned.`
          );
      }
      await d.transaction(async tx => {
        for (const cell of input.cells) {
          if (!cell.headcount) {
            await tx
              .delete(manpowerNeeds)
              .where(
                and(
                  eq(manpowerNeeds.projectId, cell.projectId),
                  eq(manpowerNeeds.day, cell.day)
                )
              );
            continue;
          }
          await tx
            .insert(manpowerNeeds)
            .values({
              projectId: cell.projectId,
              day: cell.day,
              headcount: cell.headcount,
              updatedBy: ctx.user.id,
            })
            .onDuplicateKeyUpdate({
              set: {
                headcount: cell.headcount,
                updatedBy: ctx.user.id,
                updatedAt: sql`CURRENT_TIMESTAMP`,
              },
            });
        }
      });
      return { saved: input.cells.length };
    }),

  /** Mark a person out (or back in) on given days. */
  setOut: protectedProcedure
    .input(
      z.object({
        userId: zId,
        days: z.array(zDay).min(1).max(31),
        out: z.boolean(),
        reason: z.string().trim().max(120).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const s = await sec(ctx);
      assertCanView(s);
      if (!s.isAdmin && !editableJobs(s).size)
        bad("Marking people out is for people who plan manpower on a job.");
      const setting = await getSetting<ManpowerSetting>(SETTING, {
        roleIds: [],
      });
      const pool = await poolOf(setting.roleIds ?? []);
      if (!pool.some(p => p.id === input.userId))
        bad("That person is not counted as field manpower.");
      const d = await db();
      await d.transaction(async tx => {
        const days = Array.from(new Set(input.days));
        await tx
          .delete(manpowerOut)
          .where(
            and(
              eq(manpowerOut.userId, input.userId),
              inArray(manpowerOut.day, days)
            )
          );
        if (input.out)
          await tx.insert(manpowerOut).values(
            days.map(day => ({
              userId: input.userId,
              day,
              reason: input.reason || null,
              createdBy: ctx.user.id,
            }))
          );
      });
      return { ok: true };
    }),

  /** Which job roles count as field manpower. Administrators only. */
  setRoles: protectedProcedure
    .input(z.object({ roleIds: z.array(zId).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const s = await sec(ctx);
      if (!s.isAdmin)
        bad("Only an administrator can choose which job roles count.");
      const d = await db();
      const roleIds = Array.from(new Set(input.roleIds));
      const known = roleIds.length
        ? await d
            .select({ id: jobRoles.id })
            .from(jobRoles)
            .where(inArray(jobRoles.id, roleIds))
        : [];
      if (known.length !== roleIds.length)
        bad("One of these job roles no longer exists. Reload.");
      await setSetting(SETTING, { roleIds } satisfies ManpowerSetting);
      return { roleIds };
    }),
});
