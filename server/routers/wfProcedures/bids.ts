import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  companies,
  customFieldDefs,
  projectCompanies,
} from "../../../drizzle/schema";
import { createCallerFactory, protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { requirePriv } from "../../security/guard";
import { getValues } from "../../services/customFields";
import { getApp, getAppStructure, transitionItem } from "../../services/wf";
import { projectsRouter } from "../projects";
import { bad, zDayOpt, zId, zText } from "../_util";
import { loadItem } from "./shared";

/** bids: spread into wfRouter; procedure names are part of the API. */
export const bidsProcedures = {
  /** Bid pipeline: create a job from an awarded bid and close the bid as Converted. */
  convertBid: protectedProcedure
    .input(
      z.object({
        id: zId,
        code: zText(32).nullable().optional(),
        name: zText(255).min(1).optional(),
        startDate: zDayOpt,
        deadline: zDayOpt,
        sequenceCount: z.number().int().min(1).max(40).default(4),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const item = await loadItem(input.id);
      const app = await getApp(item.appId);
      if (app.key !== "bid") bad("Only bids can be converted to jobs");
      await requirePriv(ctx, "bid.manage");
      await requirePriv(ctx, "project.create");
      const { states } = await getAppStructure(app.id);
      const cur = states.find(x => x.id === item.stateId);
      if (!(app.config?.convertStates ?? []).includes(cur?.name ?? ""))
        bad("Only awarded bids can be converted");
      const vals = (await getValues("app:bid", [item.id])).get(item.id) ?? {};
      const d = await db();
      const links: { companyId: number; role: "gc" }[] = [];
      const gcName =
        typeof vals.gc_name === "string" ? vals.gc_name.trim() : "";
      if (gcName) {
        const [existing] = await d
          .select()
          .from(companies)
          .where(eq(companies.name, gcName))
          .limit(1);
        const companyId =
          existing?.id ??
          (
            await d
              .insert(companies)
              .values({ name: gcName, type: "gc" })
              .$returningId()
          )[0].id;
        links.push({ companyId, role: "gc" });
      }
      const caller = createCallerFactory(projectsRouter)(ctx as never);
      const num = (v: unknown) =>
        typeof v === "number" && Number.isFinite(v) ? v : 0;
      const { id: projectId } = await caller.create({
        name: input.name ?? item.title,
        code: input.code ?? null,
        description:
          [
            item.description,
            typeof vals.scope_notes === "string"
              ? `Scope notes: ${vals.scope_notes}`
              : null,
          ]
            .filter(Boolean)
            .join("\n\n") || null,
        projectType:
          typeof vals.project_type === "string" ? vals.project_type : null,
        siteAddress: typeof vals.location === "string" ? vals.location : null,
        totalTons: num(vals.est_tons),
        contractValue: num(vals.est_value),
        budget:
          num(vals.est_value) *
          (1 - Math.min(90, num(vals.est_margin_pct)) / 100),
        startDate: input.startDate ?? null,
        deadline: input.deadline ?? null,
        state: "draft",
        template: "erection",
        sequenceCount: input.sequenceCount,
        companies: links,
      });
      const to = states.find(
        x => x.name === (app.config?.convertToStateName ?? "Converted")
      );
      if (to)
        await transitionItem(ctx, item.id, {
          toStateId: to.id,
          auto: true,
          comment: `Converted to job #${projectId}`,
        });
      return { projectId };
    }),

  /** Responsible-party companies on a job (for pre-filling logs). */
  jobCompanies: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requirePriv(ctx, "project.view", input.projectId);
      const d = await db();
      return d
        .select({
          role: projectCompanies.role,
          companyId: companies.id,
          name: companies.name,
        })
        .from(projectCompanies)
        .innerJoin(companies, eq(companies.id, projectCompanies.companyId))
        .where(eq(projectCompanies.projectId, input.projectId));
    }),

  fieldDefsFor: protectedProcedure
    .input(z.object({ appKey: z.string() }))
    .query(async ({ input }) => {
      const d = await db();
      return d
        .select()
        .from(customFieldDefs)
        .where(eq(customFieldDefs.entityType, `app:${input.appKey}`))
        .orderBy(asc(customFieldDefs.sortOrder));
    }),
};
