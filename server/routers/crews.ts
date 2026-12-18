import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  crewMembers,
  crews,
  taskAssignments,
  users,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { can, type SecurityData } from "../security/access";
import { hasJobModuleAccess, sec } from "../security/guard";
import { bad, notFound, zId, zText } from "./_util";

/**
 * Crews: named groups of people assigned to tasks as one unit (task_assignments.crewId).
 * Workload expands a crew line into its current members (shared/workload.ts).
 *
 * Who: the same people who may plan manpower — administrators, anyone who may view resource
 * workload, and job managers. Crew membership grants no access to any job.
 */
function assertCanManage(s: SecurityData) {
  if (!hasJobModuleAccess(s))
    bad("Your access type does not include crew planning.");
  if (!s.isAdmin && !can(s, "resource.view", null) && !s.pmProjectIds.size)
    bad(
      "Crews are managed by project managers and people who may view resource workload."
    );
}

const zName = zText(128).min(1, "Give the crew a name");

function isDuplicate(err: unknown) {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "ER_DUP_ENTRY" || e?.cause?.code === "ER_DUP_ENTRY";
}

async function getCrewOr404(id: number) {
  const d = await db();
  const [row] = await d.select().from(crews).where(eq(crews.id, id)).limit(1);
  if (!row) notFound("Crew");
  return row;
}

async function assertActiveUsers(userIds: number[]) {
  if (!userIds.length) return;
  const d = await db();
  const found = await d
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, userIds), eq(users.isActive, true)));
  if (found.length !== new Set(userIds).size)
    bad("A selected person is not an active user");
}

export const crewsRouter = router({
  /** Every crew with its members and how many task lines it is on. */
  list: protectedProcedure.query(async ({ ctx }) => {
    assertCanManage(await sec(ctx));
    const d = await db();
    const [rows, members, lines] = await Promise.all([
      d.select().from(crews).orderBy(asc(crews.name)),
      d.select().from(crewMembers),
      d
        .select({ crewId: taskAssignments.crewId, n: count() })
        .from(taskAssignments)
        .groupBy(taskAssignments.crewId),
    ]);
    return rows.map(c => ({
      id: c.id,
      name: c.name,
      leadUserId: c.leadUserId,
      memberIds: members.filter(m => m.crewId === c.id).map(m => m.userId),
      taskLines: lines.find(l => l.crewId === c.id)?.n ?? 0,
    }));
  }),

  create: protectedProcedure
    .input(
      z.object({
        name: zName,
        memberIds: z.array(zId).max(100).default([]),
        leadUserId: zId.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      assertCanManage(await sec(ctx));
      const memberIds = Array.from(new Set(input.memberIds));
      if (input.leadUserId && !memberIds.includes(input.leadUserId))
        bad("The crew lead must be on the crew");
      await assertActiveUsers(memberIds);
      const d = await db();
      try {
        return await d.transaction(async tx => {
          const [{ id }] = await tx
            .insert(crews)
            .values({
              name: input.name,
              leadUserId: input.leadUserId ?? null,
              createdBy: ctx.user.id,
            })
            .$returningId();
          if (memberIds.length)
            await tx
              .insert(crewMembers)
              .values(memberIds.map(userId => ({ crewId: id, userId })));
          return { id };
        });
      } catch (err) {
        if (isDuplicate(err))
          bad(`A crew named "${input.name}" already exists`);
        throw err;
      }
    }),

  rename: protectedProcedure
    .input(z.object({ id: zId, name: zName }))
    .mutation(async ({ ctx, input }) => {
      assertCanManage(await sec(ctx));
      await getCrewOr404(input.id);
      const d = await db();
      try {
        await d
          .update(crews)
          .set({ name: input.name })
          .where(eq(crews.id, input.id));
      } catch (err) {
        if (isDuplicate(err))
          bad(`A crew named "${input.name}" already exists`);
        throw err;
      }
      return { ok: true };
    }),

  /** Deletes the crew and takes it off every task it was assigned to. */
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      assertCanManage(await sec(ctx));
      await getCrewOr404(input.id);
      const d = await db();
      return d.transaction(async tx => {
        const [{ n }] = await tx
          .select({ n: count() })
          .from(taskAssignments)
          .where(eq(taskAssignments.crewId, input.id));
        await tx
          .delete(taskAssignments)
          .where(eq(taskAssignments.crewId, input.id));
        await tx.delete(crews).where(eq(crews.id, input.id));
        return { removedTaskLines: n };
      });
    }),

  addMembers: protectedProcedure
    .input(z.object({ id: zId, userIds: z.array(zId).min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      assertCanManage(await sec(ctx));
      await getCrewOr404(input.id);
      const userIds = Array.from(new Set(input.userIds));
      await assertActiveUsers(userIds);
      const d = await db();
      const have = await d
        .select({ userId: crewMembers.userId })
        .from(crewMembers)
        .where(eq(crewMembers.crewId, input.id));
      const fresh = userIds.filter(u => !have.some(h => h.userId === u));
      if (fresh.length)
        await d
          .insert(crewMembers)
          .values(fresh.map(userId => ({ crewId: input.id, userId })));
      return { added: fresh.length };
    }),

  /** Removing the lead also clears the crew's lead. */
  removeMember: protectedProcedure
    .input(z.object({ id: zId, userId: zId }))
    .mutation(async ({ ctx, input }) => {
      assertCanManage(await sec(ctx));
      const crew = await getCrewOr404(input.id);
      const d = await db();
      await d.transaction(async tx => {
        await tx
          .delete(crewMembers)
          .where(
            and(
              eq(crewMembers.crewId, input.id),
              eq(crewMembers.userId, input.userId)
            )
          );
        if (crew.leadUserId === input.userId)
          await tx
            .update(crews)
            .set({ leadUserId: null })
            .where(eq(crews.id, input.id));
      });
      return { ok: true };
    }),

  /** Mark one member as the crew lead, or clear the lead with null. */
  setLead: protectedProcedure
    .input(z.object({ id: zId, userId: zId.nullable() }))
    .mutation(async ({ ctx, input }) => {
      assertCanManage(await sec(ctx));
      await getCrewOr404(input.id);
      const d = await db();
      if (input.userId) {
        const [m] = await d
          .select({ id: crewMembers.id })
          .from(crewMembers)
          .where(
            and(
              eq(crewMembers.crewId, input.id),
              eq(crewMembers.userId, input.userId)
            )
          )
          .limit(1);
        if (!m) bad("The crew lead must be on the crew");
      }
      await d
        .update(crews)
        .set({ leadUserId: input.userId })
        .where(eq(crews.id, input.id));
      return { ok: true };
    }),
});
