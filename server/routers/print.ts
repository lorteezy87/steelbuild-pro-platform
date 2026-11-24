import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  companies,
  deliveries,
  projectCompanies,
  projects,
  tasks,
  users,
} from "../../drizzle/schema";
import { createCallerFactory, protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { hasJobModuleAccess, hasPriv, sec } from "../security/guard";
import { collabRouter } from "./collab";
import { dailyReportsRouter } from "./dailyReports";
import { wfRouter } from "./wf";
import { zId } from "./_util";
const dailyCaller = createCallerFactory(dailyReportsRouter);
const logCaller = createCallerFactory(wfRouter);
const collabCaller = createCallerFactory(collabRouter);
/** Read-only composition: base reads retain their existing permissions and financial masking. */
export const printRouter = router({
  daily: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const data = await dailyCaller(ctx).get(input);
      const report = data.report;
      const d = await db();
      const [project] = await d
        .select({
          id: projects.id,
          code: projects.code,
          name: projects.name,
          siteAddress: projects.siteAddress,
        })
        .from(projects)
        .where(eq(projects.id, report.projectId))
        .limit(1);
      const attachments = await collabCaller(ctx).documents({
        projectId: report.projectId,
        entityType: "dailyReport",
        entityId: report.id,
      });
      const received = await d
        .select({
          id: deliveries.id,
          loadNumber: deliveries.loadNumber,
          status: deliveries.status,
          tons: deliveries.tons,
          pieces: deliveries.pieces,
          ticketNumber: deliveries.ticketNumber,
          shortageNotes: deliveries.shortageNotes,
        })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.projectId, report.projectId),
            eq(deliveries.receivedDate, report.reportDate)
          )
        );
      const tids = [
        ...new Set(
          [
            ...data.crew.map(c => c.taskId),
            ...data.progress.map(p => p.taskId),
          ].filter((id): id is number => id != null)
        ),
      ];
      const taskNames = tids.length
        ? await d
            .select({ id: tasks.id, name: tasks.name, wbs: tasks.wbs })
            .from(tasks)
            .where(
              and(
                eq(tasks.projectId, report.projectId),
                inArray(tasks.id, tids)
              )
            )
        : [];
      return {
        ...data,
        project: project ?? null,
        attachments,
        received,
        taskNames,
      };
    }),
  log: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const data = await logCaller(ctx).get(input);
      const collab = collabCaller(ctx);
      const comments = await collab.comments({
        entityType: "logItem",
        entityId: data.item.id,
      });
      // Documents are job-module data. Logs-only viewers retain log printing but cannot escalate into documents.
      const canAttachments =
        data.item.projectId != null &&
        hasJobModuleAccess(await sec(ctx)) &&
        (await hasPriv(ctx, "project.view", data.item.projectId));
      const attachments = canAttachments
        ? await collab.documents({
            projectId: data.item.projectId!,
            entityType: "logItem",
            entityId: data.item.id,
          })
        : [];
      const ids = [
        ...new Set(
          [data.item.requestorId, data.item.assigneeId].filter(
            (id): id is number => id != null
          )
        ),
      ];
      const d = await db();
      const names = ids.length
        ? await d
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, ids))
        : [];
      const gc = data.item.projectId
        ? ((
            await d
              .select({ name: companies.name })
              .from(projectCompanies)
              .innerJoin(
                companies,
                eq(companies.id, projectCompanies.companyId)
              )
              .where(
                and(
                  eq(projectCompanies.projectId, data.item.projectId),
                  eq(projectCompanies.role, "gc")
                )
              )
              .limit(1)
          )[0]?.name ?? null)
        : null;
      return { ...data, comments, attachments, canAttachments, names, gc };
    }),
});
