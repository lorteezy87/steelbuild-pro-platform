import { and, asc, desc, eq, gte, inArray, lt, lte } from "drizzle-orm";
import { z } from "zod";
import {
  crewRoster,
  jobRoles,
  projects,
  timeCodes,
  timeEntries,
  timeEntryHistory,
  users,
} from "../../drizzle/schema";
import {
  crewFingerprint,
  diffCrew,
  hoursByWorkerDay,
  linesToCells,
  MAX_DAY_HOURS,
  round2,
  type CrewEntry,
} from "../../shared/crewHours";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { addCalendarDays } from "../engine/calendar";
import { effectivePrivileges, type SecurityData } from "../security/access";
import { financialChecker, hasJobModuleAccess, sec } from "../security/guard";
import { emit } from "../services/events";
import { recomputeProject } from "../services/recompute";
import { recordTimeHistory, type TimeChange } from "../services/timeHistory";
import { bad, zDay, zId } from "./_util";
import { assertTimeUnlocked, getTimeLock, laborRateFor } from "./time";

/**
 * Crew hours: a manager enters a week of regular and overtime hours for the crew, by job.
 *
 * Who: anyone who may approve time on a job (its project manager, or a role that grants
 * "Approve time entries") may enter crew hours for that job. Nothing new to grant.
 *
 * What is stored: ordinary time entries with source "crew", already approved by the person who
 * entered them, so they count toward job cost exactly as approved daily-report hours do. Hours that
 * came from a daily report, a personal timesheet or the API show on the same screen, read-only, so
 * the week is entered once.
 *
 * Every create, change and removal is written to time_entry_history in the same transaction.
 *
 * The screen saves by itself as people type, so a save can arrive with lines that have no hours yet:
 * those are kept as the week's assignments (crew_roster), which is what keeps a worker on a job
 * between visits.
 */
const weekOf = (start: string) =>
  Array.from({ length: 7 }, (_, i) => addCalendarDays(start, i));

/** Jobs the caller may enter crew hours on. */
function manageable(s: SecurityData) {
  const ids = new Set<number>();
  if (!hasJobModuleAccess(s)) return ids;
  s.projectWorkspace.forEach((_workspace, projectId) => {
    if (effectivePrivileges(s, projectId).has("time.approve"))
      ids.add(projectId);
  });
  return ids;
}

/** Regular and overtime codes, found the same way daily-report posting finds them. */
async function crewCodes() {
  const d = await db();
  const codes = await d.select().from(timeCodes);
  const active = codes.filter(c => c.isActive);
  const regular =
    active.find(c => c.name.toLowerCase() === "regular") ??
    active.find(c => c.multiplier === 1) ??
    null;
  const overtime =
    active.find(c => c.name.toLowerCase().startsWith("overtime")) ?? null;
  return {
    all: codes,
    regular,
    overtime: overtime && overtime.id !== regular?.id ? overtime : null,
  };
}

/** A crew entry the screen may change: entered here, not yet invoiced, not in a locked period. */
const editable = (
  e: { source: string; state: string; entryDate: string; projectId: number },
  scope: Set<number>,
  lockedThrough: string | null
) =>
  e.source === "crew" &&
  e.state === "approved" &&
  scope.has(e.projectId) &&
  (!lockedThrough || e.entryDate > lockedThrough);

const zHours = z
  .array(z.number().min(0).max(MAX_DAY_HOURS))
  .length(7)
  .refine(
    list => list.every(h => Math.round(h * 4) === h * 4),
    "Hours are entered to the quarter hour."
  );

export const crewRouter = router({
  /** Everything the crew hours screen needs for one week. */
  week: protectedProcedure
    .input(z.object({ weekStart: zDay }))
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      const scope = manageable(s);
      if (!scope.size)
        bad(
          "Crew hours are entered by a job's project manager or someone who may approve time on it. You do not have that on any job."
        );
      const d = await db();
      const days = weekOf(input.weekStart);
      const scopeIds = Array.from(scope);
      const inWeek = and(
        gte(timeEntries.entryDate, days[0]),
        lte(timeEntries.entryDate, days[6])
      );
      const all = await d
        .select({
          id: timeEntries.id,
          userId: timeEntries.userId,
          projectId: timeEntries.projectId,
          timeCodeId: timeEntries.timeCodeId,
          entryDate: timeEntries.entryDate,
          hours: timeEntries.hours,
          state: timeEntries.state,
          source: timeEntries.source,
          costAmount: timeEntries.costAmount,
        })
        .from(timeEntries)
        .where(inWeek)
        .orderBy(asc(timeEntries.id));
      const mine = all.filter(e => scope.has(e.projectId));
      // Hours on jobs the caller does not manage: only the per-day totals leave the server, so the
      // 24-hour check on screen is right without showing another manager's job.
      const elsewhere = Array.from(
        hoursByWorkerDay(all.filter(e => !scope.has(e.projectId)))
      ).map(([key, hours]) => {
        const [userId, day] = key.split(":");
        return { userId: Number(userId), day, hours };
      });
      const jobs = await d
        .select({
          id: projects.id,
          code: projects.code,
          name: projects.name,
          state: projects.state,
        })
        .from(projects)
        .where(inArray(projects.id, scopeIds))
        .orderBy(asc(projects.code), asc(projects.name));
      // Who is assigned to which job this week, hours or not.
      const roster = await d
        .select({ userId: crewRoster.userId, projectId: crewRoster.projectId })
        .from(crewRoster)
        .where(
          and(
            eq(crewRoster.weekStart, days[0]),
            inArray(crewRoster.projectId, scopeIds)
          )
        );
      const withHours = new Set([
        ...mine.map(e => e.projectId),
        ...roster.map(r => r.projectId),
      ]);
      const workerIds = new Set([
        ...mine.map(e => e.userId),
        ...roster.map(r => r.userId),
      ]);
      const people = await d
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          jobRoleId: users.jobRoleId,
          isActive: users.isActive,
        })
        .from(users);
      const roles = await d
        .select({ id: jobRoles.id, name: jobRoles.name })
        .from(jobRoles);
      const codes = await crewCodes();
      const lockedThrough = await getTimeLock();
      const fin = financialChecker(s);
      return {
        days,
        projects: jobs
          .filter(j => j.state === "active" || withHours.has(j.id))
          .map(j => ({ ...j, open: j.state === "active" })),
        workers: people
          .filter(p => p.isActive || workerIds.has(p.id))
          .map(p => ({
            id: p.id,
            name: p.name || p.email || `Person ${p.id}`,
            role: roles.find(r => r.id === p.jobRoleId)?.name ?? null,
            active: p.isActive,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        entries: mine.map(e => ({
          id: e.id,
          userId: e.userId,
          projectId: e.projectId,
          timeCodeId: e.timeCodeId,
          entryDate: e.entryDate,
          hours: e.hours,
          state: e.state,
          source: e.source,
          editable: editable(e, scope, lockedThrough),
          cost: fin(e.projectId) ? e.costAmount : null,
        })),
        elsewhere,
        roster,
        codes: {
          regularId: codes.regular?.id ?? null,
          overtimeId: codes.overtime?.id ?? null,
          regularName: codes.regular?.name ?? null,
          overtimeName: codes.overtime?.name ?? null,
          // Every code, so the payroll export gives each one its own column.
          all: codes.all.map(c => ({
            id: c.id,
            name: c.name,
            multiplier: c.multiplier,
          })),
        },
        fingerprint: crewFingerprint(mine.filter(e => e.source === "crew")),
        timeLockedThrough: lockedThrough,
      };
    }),

  /**
   * Make the stored crew hours for the week match the lines sent. Only crew-entered hours on the
   * caller's jobs are touched; a line that is no longer sent has its hours removed.
   */
  saveWeek: protectedProcedure
    .input(
      z.object({
        weekStart: zDay,
        /** The fingerprint `week` returned. A different one on the server means someone else saved. */
        fingerprint: z.string().max(40),
        lines: z
          .array(
            z.object({
              userId: zId,
              projectId: zId,
              st: zHours,
              ot: zHours,
            })
          )
          .max(600),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const s = await sec(ctx);
      const scope = manageable(s);
      if (!scope.size) bad("You may not enter crew hours.");
      const d = await db();
      const days = weekOf(input.weekStart);
      const seen = new Set<string>();
      for (const line of input.lines) {
        if (!scope.has(line.projectId))
          bad("You may not enter crew hours on one of these jobs.");
        const key = `${line.userId}:${line.projectId}`;
        if (seen.has(key))
          bad(
            "A worker is listed twice on the same job. Combine the two lines."
          );
        seen.add(key);
      }
      const codes = await crewCodes();
      if (!codes.regular)
        bad(
          'No regular time code exists. Add one named "Regular" in Admin, Time & expense codes.'
        );
      if (!codes.overtime && input.lines.some(l => l.ot.some(h => h > 0)))
        bad(
          'Overtime needs a time code named "Overtime". Add it in Admin, Time & expense codes.'
        );
      const desired = linesToCells(input.lines, days, {
        regularId: codes.regular.id,
        overtimeId: codes.overtime?.id ?? null,
      });
      const lockedThrough = await getTimeLock();

      const workerIds = Array.from(new Set(input.lines.map(l => l.userId)));
      const people = workerIds.length
        ? await d
            .select({
              id: users.id,
              name: users.name,
              isActive: users.isActive,
            })
            .from(users)
            .where(inArray(users.id, workerIds))
        : [];
      for (const id of workerIds)
        if (!people.some(p => p.id === id))
          bad("One of these workers is no longer in the register. Reload.");
      const jobIds = Array.from(new Set(input.lines.map(l => l.projectId)));
      const jobs = jobIds.length
        ? await d
            .select({
              id: projects.id,
              state: projects.state,
              name: projects.name,
            })
            .from(projects)
            .where(inArray(projects.id, jobIds))
        : [];
      const rates = new Map<number, Awaited<ReturnType<typeof laborRateFor>>>();
      for (const id of workerIds) rates.set(id, await laborRateFor(id));

      const changes: TimeChange[] = [];
      let fingerprint = "";
      let assignments = 0;
      await d.transaction(async tx => {
        const all = await tx
          .select()
          .from(timeEntries)
          .where(
            and(
              gte(timeEntries.entryDate, days[0]),
              lte(timeEntries.entryDate, days[6])
            )
          )
          .orderBy(asc(timeEntries.id))
          .for("update");
        const crew = all.filter(
          e => e.source === "crew" && scope.has(e.projectId)
        );
        if (crewFingerprint(crew) !== input.fingerprint)
          bad(
            "These crew hours were changed by someone else after you opened the week. Reload to see their changes, then enter yours again."
          );
        const open = crew.filter(e => editable(e, scope, lockedThrough));
        const fixed = crew.filter(e => !open.includes(e));

        // Hours that may not change (locked period, invoiced) have to come back exactly as stored.
        const asEntry = (e: (typeof all)[number]): CrewEntry => ({
          id: e.id,
          userId: e.userId,
          projectId: e.projectId,
          entryDate: e.entryDate,
          timeCodeId: e.timeCodeId,
          hours: e.hours,
        });
        const fixedKeys = new Map(
          fixed.map(e => [
            `${e.userId}:${e.projectId}:${e.entryDate}:${e.timeCodeId ?? ""}`,
            e,
          ])
        );
        const editableDesired = desired.filter(cell => {
          const held = fixedKeys.get(
            `${cell.userId}:${cell.projectId}:${cell.entryDate}:${cell.timeCodeId ?? ""}`
          );
          if (!held) return true;
          if (round2(held.hours) !== cell.hours)
            bad(
              held.state === "invoiced"
                ? `Hours on ${cell.entryDate} are already invoiced and cannot be changed.`
                : `Time is locked through ${lockedThrough}. Hours on ${cell.entryDate} cannot be changed.`
            );
          return false;
        });
        const sentKeys = new Set(
          desired.map(
            c =>
              `${c.userId}:${c.projectId}:${c.entryDate}:${c.timeCodeId ?? ""}`
          )
        );
        for (const [key, held] of fixedKeys)
          if (!sentKeys.has(key))
            bad(
              held.state === "invoiced"
                ? `Hours on ${held.entryDate} are already invoiced and cannot be removed.`
                : `Time is locked through ${lockedThrough}. Hours on ${held.entryDate} cannot be removed.`
            );

        const diff = diffCrew(open.map(asEntry), editableDesired);
        for (const cell of diff.create) {
          assertTimeUnlocked(cell.entryDate, lockedThrough);
          const job = jobs.find(j => j.id === cell.projectId);
          if (!job) bad("One of these jobs no longer exists. Reload.");
          if (job.state !== "active")
            bad(
              `${job.name} is not an active job. Hours already on it can be corrected, but new hours cannot be added.`
            );
          if (!people.find(p => p.id === cell.userId)?.isActive)
            bad(
              "One of these workers is no longer active in the register. Their existing hours can be corrected, but new hours cannot be added."
            );
        }

        // Hours count toward job cost, so they are not taken at $0: the same rule daily reports use.
        for (const cell of [...diff.create, ...diff.update.map(u => u.entry)])
          if (!((rates.get(cell.userId)?.cost ?? 0) > 0)) {
            const name =
              people.find(p => p.id === cell.userId)?.name ?? "A worker";
            bad(
              `No cost rate for ${name}. Set a cost rate on the person or on their job role in Admin before entering their hours, so the hours do not post at $0.`
            );
          }

        // No worker over 24 hours in a day, counting everything else recorded for them that day.
        const kept = all.filter(e => !open.includes(e));
        const totals = hoursByWorkerDay([...kept, ...editableDesired]);
        for (const cell of [...diff.create, ...diff.update.map(u => u.entry)]) {
          const total = totals.get(`${cell.userId}:${cell.entryDate}`) ?? 0;
          if (total > MAX_DAY_HOURS) {
            const name =
              people.find(p => p.id === cell.userId)?.name ?? "A worker";
            bad(
              `${name} would have ${total} hours on ${cell.entryDate}, counting hours already recorded on other jobs or reports. The most a day can hold is 24.`
            );
          }
        }

        const now = new Date();
        const money = (
          userId: number,
          timeCodeId: number | null,
          hours: number
        ) => {
          const rate = rates.get(userId)!;
          const code = codes.all.find(c => c.id === timeCodeId);
          const multiplier = code?.multiplier ?? 1;
          return {
            costAmount: round2(hours * rate.cost * multiplier),
            billAmount:
              code?.billable === false
                ? 0
                : round2(hours * rate.bill * multiplier),
          };
        };
        for (const cell of diff.create) {
          const [{ id }] = await tx
            .insert(timeEntries)
            .values({
              userId: cell.userId,
              projectId: cell.projectId,
              taskId: null,
              wfItemId: null,
              timeCodeId: cell.timeCodeId,
              entryDate: cell.entryDate,
              hours: cell.hours,
              notes: null,
              state: "approved",
              source: "crew",
              approvals: [ctx.user.id],
              approvedBy: ctx.user.id,
              approvedAt: now,
              rejectReason: null,
              ...money(cell.userId, cell.timeCodeId, cell.hours),
            })
            .$returningId();
          changes.push({
            action: "create",
            entryId: id,
            workerId: cell.userId,
            projectId: cell.projectId,
            timeCodeId: cell.timeCodeId,
            entryDate: cell.entryDate,
            hoursBefore: null,
            hoursAfter: cell.hours,
          });
        }
        for (const { entry, hours } of diff.update) {
          // The worker's rate may be missing when their role was removed; price what we can.
          if (!rates.has(entry.userId))
            rates.set(entry.userId, await laborRateFor(entry.userId));
          await tx
            .update(timeEntries)
            .set({
              hours,
              approvals: [ctx.user.id],
              approvedBy: ctx.user.id,
              approvedAt: now,
              ...money(entry.userId, entry.timeCodeId, hours),
            })
            .where(eq(timeEntries.id, entry.id));
          changes.push({
            action: "update",
            entryId: entry.id,
            workerId: entry.userId,
            projectId: entry.projectId,
            timeCodeId: entry.timeCodeId,
            entryDate: entry.entryDate,
            hoursBefore: entry.hours,
            hoursAfter: hours,
          });
        }
        if (diff.remove.length) {
          await tx.delete(timeEntries).where(
            inArray(
              timeEntries.id,
              diff.remove.map(e => e.id)
            )
          );
          for (const entry of diff.remove)
            changes.push({
              action: "delete",
              entryId: entry.id,
              workerId: entry.userId,
              projectId: entry.projectId,
              timeCodeId: entry.timeCodeId,
              entryDate: entry.entryDate,
              hoursBefore: entry.hours,
              hoursAfter: null,
            });
        }
        await recordTimeHistory(tx, ctx.user, "crew", changes);

        // The week's assignments: every line sent, with or without hours, on the caller's jobs.
        const assigned = await tx
          .select()
          .from(crewRoster)
          .where(
            and(
              eq(crewRoster.weekStart, days[0]),
              inArray(crewRoster.projectId, Array.from(scope))
            )
          );
        const wanted = new Set(
          input.lines.map(l => `${l.userId}:${l.projectId}`)
        );
        const have = new Set(assigned.map(r => `${r.userId}:${r.projectId}`));
        const gone = assigned.filter(
          r => !wanted.has(`${r.userId}:${r.projectId}`)
        );
        if (gone.length)
          await tx.delete(crewRoster).where(
            inArray(
              crewRoster.id,
              gone.map(r => r.id)
            )
          );
        const added = input.lines.filter(
          l => !have.has(`${l.userId}:${l.projectId}`)
        );
        if (added.length)
          await tx.insert(crewRoster).values(
            added.map(l => ({
              weekStart: days[0],
              userId: l.userId,
              projectId: l.projectId,
              createdBy: ctx.user.id,
            }))
          );
        assignments = added.length + gone.length;
        const after = await tx
          .select({
            id: timeEntries.id,
            hours: timeEntries.hours,
            timeCodeId: timeEntries.timeCodeId,
            projectId: timeEntries.projectId,
            source: timeEntries.source,
          })
          .from(timeEntries)
          .where(
            and(
              gte(timeEntries.entryDate, days[0]),
              lte(timeEntries.entryDate, days[6]),
              eq(timeEntries.source, "crew")
            )
          );
        fingerprint = crewFingerprint(
          after.filter(e => scope.has(e.projectId))
        );
      });

      // Job cost totals follow the hours.
      for (const projectId of new Set(changes.map(c => c.projectId)))
        await recomputeProject(projectId);
      for (const change of changes)
        await emit(
          ctx,
          "timeEntry",
          change.action === "create" ? "add" : change.action,
          {
            id: change.entryId,
            projectId: change.projectId,
            entryDate: change.entryDate,
          }
        );
      return {
        created: changes.filter(c => c.action === "create").length,
        updated: changes.filter(c => c.action === "update").length,
        removed: changes.filter(c => c.action === "delete").length,
        /** Workers added to or taken off a job for the week, hours aside. */
        assignments,
        fingerprint,
      };
    }),

  /** The record of every change to hours, newest first. Limited to jobs the caller manages. */
  history: protectedProcedure
    .input(
      z.object({
        /** Work date range. */
        from: zDay.optional(),
        to: zDay.optional(),
        workerId: zId.optional(),
        projectId: zId.optional(),
        /** Return rows older than this id (the last id of the page before). */
        cursor: zId.optional(),
        limit: z.number().int().min(1).max(500).default(100),
      })
    )
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      const scope = manageable(s);
      if (!scope.size) bad("You may not view crew hours history.");
      if (input.projectId && !scope.has(input.projectId))
        bad("You may not view crew hours history for that job.");
      const d = await db();
      const rows = await d
        .select()
        .from(timeEntryHistory)
        .where(
          and(
            // Admins see history for jobs that have since been deleted too.
            s.isAdmin
              ? undefined
              : inArray(timeEntryHistory.projectId, Array.from(scope)),
            input.projectId
              ? eq(timeEntryHistory.projectId, input.projectId)
              : undefined,
            input.workerId
              ? eq(timeEntryHistory.workerId, input.workerId)
              : undefined,
            input.from
              ? gte(timeEntryHistory.entryDate, input.from)
              : undefined,
            input.to ? lte(timeEntryHistory.entryDate, input.to) : undefined,
            input.cursor ? lt(timeEntryHistory.id, input.cursor) : undefined
          )
        )
        .orderBy(desc(timeEntryHistory.id))
        .limit(input.limit + 1);
      return {
        rows: rows.slice(0, input.limit),
        more: rows.length > input.limit,
      };
    }),
});
