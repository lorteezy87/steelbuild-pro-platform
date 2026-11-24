import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  LIFT_PLAN_STATUSES,
  MAX_PLANS_PER_JOB,
  defaultLiftPlanData,
  liftPlanDataSchema,
  type LiftPlanData,
  type LiftPlanStatus,
} from "@shared/lift";
import { issueBlockers } from "@shared/liftMath";
import { liftPlans, projects, users } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import {
  hasJobModuleAccess,
  requireJobModule,
  sec,
  visibleProjects,
} from "../security/guard";
import { effectivePrivileges } from "../security/access";
import { zId, zText } from "./_util";

const conflict = () =>
  new TRPCError({
    code: "CONFLICT",
    message:
      "This lift plan was changed by someone else. Reload to see the latest version.",
  });
const notFound = () =>
  new TRPCError({ code: "NOT_FOUND", message: "Lift plan not found." });

/** Parse stored plan data; invalid stored documents are reported, never silently replaced. */
function readData(raw: unknown): {
  data: LiftPlanData | null;
  error: string | null;
} {
  const parsed = liftPlanDataSchema.safeParse(raw);
  return parsed.success
    ? { data: parsed.data, error: null }
    : { data: null, error: "Stored plan data could not be read." };
}

/** Validate submitted plan data; invalid input is a 400 with the first field problem, not a server error. */
function parseInput(raw: unknown): LiftPlanData {
  const parsed = liftPlanDataSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const where = issue?.path?.length ? ` (${issue.path.join(".")})` : "";
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `The lift plan has an invalid value${where}: ${issue?.message ?? "invalid data"}`,
  });
}

const affected = (result: unknown) => {
  const header = Array.isArray(result) ? result[0] : result;
  return Number(
    (header as { affectedRows?: number } | undefined)?.affectedRows ?? 0
  );
};

async function loadPlan(id: number) {
  const d = await db();
  const [row] = await d
    .select()
    .from(liftPlans)
    .where(eq(liftPlans.id, id))
    .limit(1);
  if (!row) throw notFound();
  return row;
}

/** Allowed status transitions. Issued plans are read-only until reopened (→ draft) or voided. */
const TRANSITIONS: Record<LiftPlanStatus, LiftPlanStatus[]> = {
  draft: ["issued", "void"],
  issued: ["draft", "void"],
  void: ["draft"],
};

export const liftsRouter = router({
  /** Scratch-plan destination picker: intersect visibility, module tier and deny-wins edit privileges. */
  editableJobs: protectedProcedure.query(async ({ ctx }) => {
    const security = await sec(ctx);
    if (!hasJobModuleAccess(security)) return [];
    const ids = (await visibleProjects(ctx)).filter(id =>
      effectivePrivileges(security, id).has("project.edit")
    );
    if (!ids.length) return [];
    const d = await db();
    return d
      .select({ id: projects.id, code: projects.code, name: projects.name })
      .from(projects)
      .where(inArray(projects.id, ids))
      .orderBy(desc(projects.updatedAt));
  }),
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      const d = await db();
      const rows = await d
        .select({ plan: liftPlans, updatedByName: users.name })
        .from(liftPlans)
        .leftJoin(users, eq(users.id, liftPlans.updatedBy))
        .where(eq(liftPlans.projectId, input.projectId))
        .orderBy(desc(liftPlans.updatedAt));
      return rows.map(({ plan, updatedByName }) => {
        const { data } = readData(plan.data);
        return {
          id: plan.id,
          projectId: plan.projectId,
          name: plan.name,
          status: plan.status as LiftPlanStatus,
          version: plan.version,
          updatedAt: plan.updatedAt,
          issuedAt: plan.issuedAt,
          updatedByName: updatedByName ?? null,
          craneLabel: data?.crane.label ?? null,
          chartName: data?.crane.chart.name ?? null,
          demoChart: data?.crane.chart.demo ?? null,
          liftCount: data?.lifts.length ?? 0,
          readable: !!data,
        };
      });
    }),

  get: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const row = await loadPlan(input.id);
      await requireJobModule(ctx, row.projectId, "project.view");
      const d = await db();
      const ids = [row.createdBy, row.updatedBy, row.issuedBy].filter(
        (v): v is number => typeof v === "number"
      );
      const names = ids.length
        ? await d
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, ids))
        : [];
      const nameOf = (uid: number | null) =>
        uid == null
          ? null
          : (names.find(n => n.id === uid)?.name ?? "Former user");
      const { data, error } = readData(row.data);
      return {
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        status: row.status as LiftPlanStatus,
        version: row.version,
        data,
        dataError: error,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        issuedAt: row.issuedAt,
        createdByName: nameOf(row.createdBy),
        updatedByName: nameOf(row.updatedBy),
        issuedByName: nameOf(row.issuedBy),
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        name: zText(160).min(1),
        data: z.unknown().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      const data =
        input.data === undefined
          ? defaultLiftPlanData()
          : parseInput(input.data);
      const d = await db();
      const [{ n }] = await d
        .select({ n: count() })
        .from(liftPlans)
        .where(eq(liftPlans.projectId, input.projectId));
      if (n >= MAX_PLANS_PER_JOB)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `A job can hold up to ${MAX_PLANS_PER_JOB} lift plans. Delete old drafts first.`,
        });
      const result = await d.insert(liftPlans).values({
        projectId: input.projectId,
        name: input.name,
        status: "draft",
        version: 1,
        data,
        createdBy: ctx.user.id,
        updatedBy: ctx.user.id,
      });
      const header = (Array.isArray(result) ? result[0] : result) as {
        insertId?: number;
      };
      return { id: Number(header.insertId) };
    }),

  save: protectedProcedure
    .input(
      z.object({
        id: zId,
        expectedVersion: z.number().int().positive(),
        name: zText(160).min(1),
        data: z.unknown(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const row = await loadPlan(input.id);
      await requireJobModule(ctx, row.projectId, "project.edit");
      if (row.status !== "draft")
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Issued and void plans are read-only. Reopen the plan as a draft to edit it.",
        });
      const data = parseInput(input.data);
      const d = await db();
      const result = await d
        .update(liftPlans)
        .set({
          name: input.name,
          data,
          version: input.expectedVersion + 1,
          updatedBy: ctx.user.id,
        })
        .where(
          and(
            eq(liftPlans.id, row.id),
            eq(liftPlans.version, input.expectedVersion),
            eq(liftPlans.status, "draft")
          )
        );
      if (!affected(result)) throw conflict();
      return { id: row.id, version: input.expectedVersion + 1 };
    }),

  setStatus: protectedProcedure
    .input(
      z.object({
        id: zId,
        expectedVersion: z.number().int().positive(),
        status: z.enum(LIFT_PLAN_STATUSES),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const row = await loadPlan(input.id);
      await requireJobModule(ctx, row.projectId, "project.edit");
      const from = row.status as LiftPlanStatus;
      // Validate exactly the document that will be updated: a newer save must not slip in after the checks.
      if (row.version !== input.expectedVersion) throw conflict();
      if (!TRANSITIONS[from]?.includes(input.status))
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `A ${from} plan cannot be changed to ${input.status}.`,
        });
      if (input.status === "issued") {
        const { data } = readData(row.data);
        if (!data)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "The stored plan could not be read, so it cannot be issued.",
          });
        const blockers = issueBlockers(data);
        if (blockers.length)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `This plan cannot be issued: ${blockers.slice(0, 6).join(" ")}`,
          });
      }
      const d = await db();
      const issuing = input.status === "issued";
      const result = await d
        .update(liftPlans)
        .set({
          status: input.status,
          version: input.expectedVersion + 1,
          updatedBy: ctx.user.id,
          issuedBy: issuing
            ? ctx.user.id
            : input.status === "draft"
              ? null
              : row.issuedBy,
          issuedAt: issuing
            ? new Date()
            : input.status === "draft"
              ? null
              : row.issuedAt,
        })
        .where(
          and(
            eq(liftPlans.id, row.id),
            eq(liftPlans.version, input.expectedVersion),
            eq(liftPlans.status, from)
          )
        );
      if (!affected(result)) throw conflict();
      return {
        id: row.id,
        version: input.expectedVersion + 1,
        status: input.status,
      };
    }),

  duplicate: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const row = await loadPlan(input.id);
      await requireJobModule(ctx, row.projectId, "project.edit");
      const { data } = readData(row.data);
      if (!data)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "The stored plan could not be read, so it cannot be copied.",
        });
      const d = await db();
      const [{ n }] = await d
        .select({ n: count() })
        .from(liftPlans)
        .where(eq(liftPlans.projectId, row.projectId));
      if (n >= MAX_PLANS_PER_JOB)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `A job can hold up to ${MAX_PLANS_PER_JOB} lift plans. Delete old drafts first.`,
        });
      const result = await d.insert(liftPlans).values({
        projectId: row.projectId,
        name: `Copy of ${row.name}`.slice(0, 160),
        status: "draft",
        version: 1,
        data,
        createdBy: ctx.user.id,
        updatedBy: ctx.user.id,
      });
      const header = (Array.isArray(result) ? result[0] : result) as {
        insertId?: number;
      };
      return { id: Number(header.insertId) };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId, expectedVersion: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const row = await loadPlan(input.id);
      await requireJobModule(ctx, row.projectId, "project.edit");
      if (row.status !== "draft")
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            row.status === "issued"
              ? "An issued plan cannot be deleted. Void it to retire it, or reopen it as a draft first."
              : "Voided plans stay in the job record and cannot be deleted.",
        });
      const d = await db();
      const result = await d
        .delete(liftPlans)
        .where(
          and(
            eq(liftPlans.id, row.id),
            eq(liftPlans.version, input.expectedVersion),
            eq(liftPlans.status, "draft")
          )
        );
      if (!affected(result)) throw conflict();
      return { id: row.id };
    }),
});
