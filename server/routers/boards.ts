import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  dashboardFiltersSchema,
  dashboardVisible,
  dashboardWidgetsSchema,
  type DashboardFiltersInput,
} from "@shared/dashboardWidgets";
import {
  DASHBOARD_TEMPLATES,
  captureCompanyTemplate,
  companyTemplateCopyPlan,
  companyTemplateSummary,
  copyTemplateWidgets,
  dashboardTemplateByKey,
  dashboardTemplateKey,
  remapTemplateReports,
  templateReportIds,
} from "@shared/dashboardTemplates";
import {
  dashboardTemplates,
  dashboards,
  projects,
  reports,
  securityRoles,
  users,
  type DashboardWidget,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { can } from "../security/access";
import { requireAdmin, sec, visibleProjects } from "../security/guard";
import { effectiveRoleIds } from "../security/roleMembership";
import { dashboardWidgetEngine } from "../services/dashboardWidgets";
import { bad, zId, zText } from "./_util";
import { configSchema } from "./reports";

type Ctx = Parameters<typeof sec>[0];
async function loadDashboard(ctx: Ctx, id: number) {
  const d = await db();
  const [b] = await d
    .select()
    .from(dashboards)
    .where(eq(dashboards.id, id))
    .limit(1);
  if (!b)
    throw new TRPCError({ code: "NOT_FOUND", message: "Dashboard not found" });
  const s = await sec(ctx);
  if (
    !dashboardVisible(
      b,
      ctx.user.id,
      s.isAdmin,
      effectiveRoleIds(s)
    )
  )
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "This dashboard is private or restricted to selected roles",
    });
  return b;
}
function requireOwner(ctx: Ctx, b: { ownerId: number }) {
  if (b.ownerId !== ctx.user.id && ctx.user.role !== "admin")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the owner or an administrator can change this dashboard",
    });
}
async function executeWidgets(
  ctx: Ctx,
  widgets: DashboardWidget[],
  filters?: DashboardFiltersInput | null
) {
  const engine = await dashboardWidgetEngine(ctx, filters);
  const ids = widgets.flatMap(w => {
    const id = w.type === "kpi" ? w.config?.reportId : w.reportId;
    return typeof id === "number" ? [id] : [];
  });
  const d = await db();
  const reps = ids.length
    ? await d.select().from(reports).where(inArray(reports.id, ids))
    : [];
  const rendered = await Promise.all(
    widgets.map(w => {
      const id = w.type === "kpi" ? w.config?.reportId : w.reportId;
      const r = reps.find(r => r.id === id);
      const visible =
        r &&
        (r.ownerId === ctx.user.id || r.isShared || ctx.user.role === "admin");
      return engine.render(
        w,
        visible ? { id: r.id, name: r.name, config: r.config } : null
      );
    })
  );
  return {
    widgets: rendered,
    appliedFilters: engine.filters,
    params: engine.params,
    today: engine.today,
    jobs: engine.jobs,
    financialProjectCount: engine.financialProjectCount,
  };
}
const saveInput = z.object({
  id: zId.optional(),
  name: zText(200).min(1),
  description: z.string().max(4000).nullable().optional(),
  isShared: z.boolean().default(false),
  shareRoleIds: z.array(zId).max(100).nullable().optional(),
  filters: dashboardFiltersSchema.nullable().optional(),
  widgets: dashboardWidgetsSchema,
  expectedUpdatedAt: z.date().optional(),
});
export const boardsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const d = await db(),
      s = await sec(ctx);
    const roleIds = effectiveRoleIds(s);
    const rows = await d
      .select({ b: dashboards, ownerName: users.name })
      .from(dashboards)
      .leftJoin(users, eq(users.id, dashboards.ownerId))
      .where(
        s.isAdmin
          ? undefined
          : or(
              eq(dashboards.ownerId, ctx.user.id),
              eq(dashboards.isShared, true)
            )
      )
      .orderBy(desc(dashboards.updatedAt));
    return rows
      .filter(x =>
        dashboardVisible(
          x.b,
          ctx.user.id,
          s.isAdmin,
          roleIds
        )
      )
      .map(x => ({
        ...x.b,
        ownerName: x.ownerName,
        mine: x.b.ownerId === ctx.user.id,
      }));
  }),
  get: protectedProcedure
    .input(z.object({ id: zId, filters: dashboardFiltersSchema.optional() }))
    .query(async ({ ctx, input }) => {
      const b = await loadDashboard(ctx, input.id);
      return {
        ...b,
        mine: b.ownerId === ctx.user.id,
        canEdit: b.ownerId === ctx.user.id || ctx.user.role === "admin",
        ...(await executeWidgets(
          ctx,
          b.widgets,
          input.filters ?? (b.filters as DashboardFiltersInput | null)
        )),
      };
    }),
  /** Visible jobs and security-role labels only; no financial or report data. */
  pickers: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx),
      d = await db(),
      ids = await visibleProjects(ctx);
    const jobs = ids.length
      ? await d
          .select({
            id: projects.id,
            code: projects.code,
            name: projects.name,
            workspaceId: projects.workspaceId,
          })
          .from(projects)
          .where(inArray(projects.id, ids))
      : [];
    return {
      jobs,
      roles: [...s.roles.values()].map(r => ({ id: r.id, key: r.key })),
      canCreateReports: s.isAdmin || can(s, "report.create", null),
    };
  }),
  preview: protectedProcedure
    .input(
      z.object({
        widgets: dashboardWidgetsSchema,
        filters: dashboardFiltersSchema.optional(),
      })
    )
    .query(async ({ ctx, input }) =>
      executeWidgets(ctx, input.widgets, input.filters)
    ),
  save: protectedProcedure.input(saveInput).mutation(async ({ ctx, input }) => {
    const d = await db();
    const s = await sec(ctx);
    if (input.shareRoleIds?.some(id => !s.roles.has(id)))
      bad("A selected security role no longer exists");
    const values = {
      name: input.name,
      description: input.description,
      isShared: input.isShared,
      shareRoleIds: input.isShared
        ? [...new Set(input.shareRoleIds ?? [])]
        : null,
      filters: input.filters,
      widgets: input.widgets,
    };
    if (input.id) {
      const b = await loadDashboard(ctx, input.id);
      requireOwner(ctx, b);
      if (!input.expectedUpdatedAt)
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "Reload this dashboard before saving; its edit version is required",
        });
      // MySQL timestamp has second precision: force a strictly increasing revision,
      // including two changes in one second, and claim atomically in the UPDATE.
      const [result] = await d
        .update(dashboards)
        .set({
          ...values,
          updatedAt: sql`GREATEST(CURRENT_TIMESTAMP, DATE_ADD(${dashboards.updatedAt}, INTERVAL 1 SECOND))`,
        })
        .where(
          and(
            eq(dashboards.id, b.id),
            eq(dashboards.updatedAt, input.expectedUpdatedAt)
          )
        );
      if (!result.affectedRows)
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "This dashboard changed in another tab. Your changes were not saved. Reload and reapply them.",
        });
      return { id: b.id };
    }
    const [{ id }] = await d
      .insert(dashboards)
      .values({ ...values, ownerId: ctx.user.id })
      .$returningId();
    return { id };
  }),
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const b = await loadDashboard(ctx, input.id);
      requireOwner(ctx, b);
      const d = await db();
      await d.delete(dashboards).where(eq(dashboards.id, b.id));
      return { ok: true };
    }),
  templates: protectedProcedure.query(async () => {
    const d = await db();
    const company = await d
      .select()
      .from(dashboardTemplates)
      .orderBy(desc(dashboardTemplates.updatedAt));
    return {
      builtin: DASHBOARD_TEMPLATES.map(t => ({
        key: t.key,
        version: t.version,
        name: t.name,
        description: t.description,
        category: t.category,
        widgets: t.widgets,
        requiresJob: !!t.requiresJob,
        reportCount: t.reports?.length ?? 0,
      })),
      // Never send captured private report definitions to the gallery client.
      company: company.map(t => ({ ...t, ...companyTemplateSummary(t.widgets) })),
    };
  }),
  createFromTemplate: protectedProcedure
    .input(
      z
        .object({
          key: z.string().max(64).optional(),
          companyId: zId.optional(),
          projectId: zId.optional(),
          name: zText(200).min(1).optional(),
        })
        .refine(i => !!i.key !== !!i.companyId, "Choose one template")
    )
    .mutation(async ({ ctx, input }) => {
      const d = await db(),
        s = await sec(ctx);
      const builtin = input.key ? dashboardTemplateByKey(input.key) : undefined;
      const [company] = input.companyId
        ? await d
            .select()
            .from(dashboardTemplates)
            .where(eq(dashboardTemplates.id, input.companyId))
            .limit(1)
        : [];
      if (!builtin && !company)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Template not found",
        });
      if (builtin?.requiresJob && !input.projectId)
        bad("Choose a job for this template");
      if (
        input.projectId &&
        !(await visibleProjects(ctx)).includes(input.projectId)
      )
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You cannot use this job",
        });
      const createReports = s.isAdmin || can(s, "report.create", null);
      const companyPlan = company
        ? companyTemplateCopyPlan(company.widgets, createReports)
        : undefined;
      let widgets = builtin
        ? copyTemplateWidgets(builtin)
        : companyPlan!.widgets;
      dashboardWidgetsSchema.parse(widgets);
      // Reuse report-save validation; a bad definition cannot leave a partial copy.
      for (const r of companyPlan?.reports ?? []) configSchema.parse(r.config);
      const filters = input.projectId
        ? { projectIds: [input.projectId] }
        : (company?.filters ?? {});
      let reportCount = 0;
      // All report rows and the dashboard copy commit together, never half a template.
      const id = await d.transaction(async tx => {
        if (builtin?.reports && createReports)
          for (const r of builtin.reports) {
            const [{ id: reportId }] = await tx
              .insert(reports)
              .values({
                ownerId: ctx.user.id,
                name: r.name,
                description: r.description,
                isShared: false,
                config: {
                  ...r.config,
                  templateKey: dashboardTemplateKey(builtin),
                },
              })
              .$returningId();
            const slot = widgets.findIndex(w => w.id === r.slotId);
            if (slot >= 0) {
              const old = widgets[slot];
              widgets[slot] = r.asKpi
                ? {
                    id: old.id,
                    type: "kpi",
                    size: old.size,
                    title: r.name,
                    config: { reportId, higherIsBetter: true, amberPct: 10 },
                  }
                : {
                    id: old.id,
                    type: "report",
                    size: old.size,
                    title: r.name,
                    reportId,
                  };
            }
            reportCount++;
          }
        if (companyPlan) {
          const reportIds = new Map<number, number>();
          for (const r of companyPlan.reports) {
            const [{ id: reportId }] = await tx
              .insert(reports)
              .values({
                ownerId: ctx.user.id,
                name: r.name,
                description: r.description,
                isShared: false,
                config: r.config,
              })
              .$returningId();
            reportIds.set(r.sourceId, reportId);
            reportCount++;
          }
          widgets = remapTemplateReports(widgets, reportIds);
        }
        dashboardWidgetsSchema.parse(widgets);
        const [{ id }] = await tx
          .insert(dashboards)
          .values({
            name: input.name ?? builtin?.name ?? company!.name,
            description: builtin?.description ?? company?.description,
            ownerId: ctx.user.id,
            isShared: false,
            shareRoleIds: null,
            widgets,
            filters,
            templateKey: builtin
              ? dashboardTemplateKey(builtin)
              : `company:${company!.id}`,
          })
          .$returningId();
        return id;
      });
      return {
        id,
        reportCount,
        message:
          companyPlan?.restrictedWidgetCount
            ? "Private dashboard created. Report creation access is required to copy saved reports; report-dependent widgets were replaced with explanatory notes. Built-in widgets, built-in KPIs and notes are kept. Nothing is shared."
            : companyPlan?.unavailableWidgetCount
              ? "Private dashboard created. Some saved report definitions are missing from this older or incomplete company template; those widgets were replaced with notes. Ask an administrator to save a new template. Nothing is shared."
            : builtin?.reports?.length && !createReports
            ? "Private dashboard created with built-in / KPI / note fallbacks. Report creation access is required to add the template's saved reports."
            : `Your private editable copy is ready.${reportCount ? ` ${reportCount} private saved reports were created, owned by you.` : ""} Nothing is shared.`,
      };
    }),
  saveCompanyTemplate: protectedProcedure
    .input(
      z.object({
        id: zId,
        name: zText(200).min(1),
        description: z.string().max(4000).optional(),
        category: zText(48).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      requireAdmin(ctx);
      const b = await loadDashboard(ctx, input.id),
        d = await db();
      const widgets = dashboardWidgetsSchema.parse(b.widgets);
      const reportIds = templateReportIds(widgets);
      const sourceReports = reportIds.length
        ? await d.select().from(reports).where(inArray(reports.id, reportIds))
        : [];
      const payload = captureCompanyTemplate(widgets, sourceReports, {
        userId: ctx.user.id,
        isAdmin: ctx.user.role === "admin",
      });
      for (const r of payload.reports) configSchema.parse(r.config);
      const [{ id }] = await d
        .insert(dashboardTemplates)
        .values({
          name: input.name,
          description: input.description ?? b.description,
          category: input.category ?? "Company",
          // The physical JSON column accepts the versioned envelope. Its schema
          // type still describes legacy arrays; no database migration is needed.
          widgets: payload as unknown as DashboardWidget[],
          filters: b.filters,
          createdBy: ctx.user.id,
        })
        .$returningId();
      return { id };
    }),
  renameCompanyTemplate: protectedProcedure
    .input(z.object({ id: zId, name: zText(200).min(1) }))
    .mutation(async ({ ctx, input }) => {
      requireAdmin(ctx);
      const d = await db();
      await d
        .update(dashboardTemplates)
        .set({ name: input.name })
        .where(eq(dashboardTemplates.id, input.id));
      return { ok: true };
    }),
  removeCompanyTemplate: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      requireAdmin(ctx);
      const d = await db();
      await d
        .delete(dashboardTemplates)
        .where(eq(dashboardTemplates.id, input.id));
      return { ok: true };
    }),
});
