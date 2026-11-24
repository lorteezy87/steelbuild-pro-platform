import { TRPCError } from "@trpc/server";
import { and, desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { REPORT_SOURCES, type SourceKey } from "@shared/reports";
import {
  reportStars,
  reports,
  users,
  type ReportConfig,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { hasJobModuleAccess, hasPriv, sec } from "../security/guard";
import {
  assertReportSourceAccess,
  runReport,
  sourceColumns,
} from "../services/reports";
import { bad, zId, zText } from "./_util";
import { REPORT_TEMPLATES } from "../../shared/reportTemplates";

const sourceKey = z.enum(
  Object.keys(REPORT_SOURCES) as [SourceKey, ...SourceKey[]]
);
const date = z.iso.date();
export const runParamsSchema = z
  .object({
    projectIds: z.array(zId).max(500).optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .refine(p => !p.from || !p.to || p.from <= p.to, "From must precede to");
const scalar = z.union([
  z.string().max(2000),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const configSchema = z.object({
  source: sourceKey,
  appKey: z.string().max(48).optional(),
  columns: z.array(z.string().max(80)).max(40),
  filters: z
    .array(
      z.object({
        field: z.string().max(80),
        op: z.string().max(16),
        value: z.union([scalar, z.array(scalar).max(100)]).optional(),
      })
    )
    .max(20),
  groupBy: z.string().max(80).optional(),
  sort: z
    .array(
      z.object({ field: z.string().max(80), dir: z.enum(["asc", "desc"]) })
    )
    .max(4)
    .optional(),
  output: z.enum(["table", "bar", "line", "pie", "kpi", "stacked", "pivot"]),
  metric: z
    .object({
      field: z.string().max(80).optional(),
      agg: z.enum(["count", "sum", "avg", "min", "max"]),
    })
    .optional(),
  dateBucket: z.enum(["day", "week", "month"]).optional(),
  cumulative: z.boolean().optional(),
  limit: z.number().int().min(1).max(15000).optional(),
  seriesBy: z.string().max(80).optional(),
  subtotals: z.boolean().optional(),
  kpi: z
    .object({
      target: z.number().finite().min(-1e15).max(1e15).optional(),
      higherIsBetter: z.boolean().optional(),
      amberPct: z.number().min(0).max(100).optional(),
    })
    .optional(),
  params: z
    .object({
      askJob: z.boolean().optional(),
      askRange: z.boolean().optional(),
      dateField: z.string().max(80).optional(),
    })
    .optional(),
  templateKey: z.string().max(80).optional(),
});

type Ctx = Parameters<typeof sec>[0];

async function canAuthor(ctx: Ctx) {
  return ctx.user.role === "admin" || (await hasPriv(ctx, "report.create"));
}

export async function loadReport(ctx: Ctx, id: number) {
  const d = await db();
  const [r] = await d.select().from(reports).where(eq(reports.id, id)).limit(1);
  if (!r)
    throw new TRPCError({ code: "NOT_FOUND", message: "Report not found" });
  if (r.ownerId !== ctx.user.id && !r.isShared && ctx.user.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "This report is private",
    });
  }
  return r;
}

export const reportsRouter = router({
  templates: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx);
    return REPORT_TEMPLATES.filter(t => {
      try {
        assertReportSourceAccess(s, t.config.source as SourceKey);
        return true;
      } catch {
        return false;
      }
    });
  }),
  sources: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx);
    const moduleAccess = hasJobModuleAccess(s);
    return Object.values(REPORT_SOURCES)
      .filter(s => moduleAccess || s.key === "logs")
      .filter(source => {
        try {
          assertReportSourceAccess(s, source.key);
          return true;
        } catch {
          return false;
        }
      })
      .map(s => ({
        key: s.key,
        label: s.label,
        defaultColumns: s.defaultColumns,
      }));
  }),

  columns: protectedProcedure
    .input(
      z.object({ source: sourceKey, appKey: z.string().max(48).optional() })
    )
    .query(async ({ ctx, input }) => {
      assertReportSourceAccess(await sec(ctx), input.source);
      return sourceColumns(input.source, input.appKey);
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const rows = await d
      .select({ r: reports, ownerName: users.name })
      .from(reports)
      .leftJoin(users, eq(users.id, reports.ownerId))
      .where(
        ctx.user.role === "admin"
          ? undefined
          : or(eq(reports.ownerId, ctx.user.id), eq(reports.isShared, true))
      )
      .orderBy(desc(reports.updatedAt));
    const stars = await d
      .select()
      .from(reportStars)
      .where(eq(reportStars.userId, ctx.user.id));
    const starred = new Set(stars.map(s => s.reportId));
    return rows.map(x => ({
      ...x.r,
      ownerName: x.ownerName,
      starred: starred.has(x.r.id),
      mine: x.r.ownerId === ctx.user.id,
    }));
  }),

  get: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const r = await loadReport(ctx, input.id);
      return {
        ...r,
        mine: r.ownerId === ctx.user.id,
        canEdit: r.ownerId === ctx.user.id || ctx.user.role === "admin",
      };
    }),

  run: protectedProcedure
    .input(
      z.object({ config: configSchema, params: runParamsSchema.optional() })
    )
    .query(async ({ ctx, input }) => {
      // Source catalog/custom fields are checked by the engine; legacy saved configs remain valid.
      return runReport(
        await sec(ctx),
        input.config as ReportConfig,
        input.params
      );
    }),

  runSaved: protectedProcedure
    .input(z.object({ id: zId, params: runParamsSchema.optional() }))
    .query(async ({ ctx, input }) => {
      const r = await loadReport(ctx, input.id);
      return {
        report: r,
        result: await runReport(await sec(ctx), r.config, input.params),
      };
    }),

  save: protectedProcedure
    .input(
      z.object({
        id: zId.optional(),
        name: zText(200).min(1),
        description: z.string().max(2000).nullable().optional(),
        isShared: z.boolean().default(false),
        config: configSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!(await canAuthor(ctx)))
        bad("You don't have permission to create reports");
      assertReportSourceAccess(await sec(ctx), input.config.source);
      const d = await db();
      if (input.id) {
        const r = await loadReport(ctx, input.id);
        if (r.ownerId !== ctx.user.id && ctx.user.role !== "admin")
          bad("Only the owner can edit this report");
        await d
          .update(reports)
          .set({
            name: input.name,
            description: input.description ?? null,
            isShared: input.isShared,
            config: input.config as ReportConfig,
          })
          .where(eq(reports.id, input.id));
        return { id: input.id };
      }
      const [{ id }] = await d
        .insert(reports)
        .values({
          name: input.name,
          description: input.description ?? null,
          isShared: input.isShared,
          config: input.config as ReportConfig,
          ownerId: ctx.user.id,
        })
        .$returningId();
      return { id };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const r = await loadReport(ctx, input.id);
      if (r.ownerId !== ctx.user.id && ctx.user.role !== "admin")
        bad("Only the owner can delete this report");
      const d = await db();
      await d.delete(reportStars).where(eq(reportStars.reportId, r.id));
      await d.delete(reports).where(eq(reports.id, r.id));
      return { ok: true };
    }),

  star: protectedProcedure
    .input(z.object({ id: zId, starred: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await loadReport(ctx, input.id);
      const d = await db();
      if (input.starred) {
        await d
          .insert(reportStars)
          .values({ reportId: input.id, userId: ctx.user.id })
          .onDuplicateKeyUpdate({ set: { userId: ctx.user.id } });
      } else {
        await d
          .delete(reportStars)
          .where(
            and(
              eq(reportStars.reportId, input.id),
              eq(reportStars.userId, ctx.user.id)
            )
          );
      }
      return { ok: true };
    }),
});
