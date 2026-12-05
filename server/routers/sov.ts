import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { payAppLines, payApps, sovLines } from "../../drizzle/schema";
import {
  computePayApp,
  sortSovLines,
  type PayAppInput,
  type SovLineInput,
  type SovSection,
} from "@shared/payApp";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { can } from "../security/access";
import { logActivity } from "../services/events";
import { assertItemAsSeen, decisionStamp } from "../services/decisionStamp";
import { changeOrderTotals } from "./financials";
import {
  bad,
  getProjectOr404,
  notFound,
  round2,
  zDay,
  zDayOpt,
  zId,
  zText,
} from "./_util";

const zSection = z.enum(["base", "change_order"]);
const zPct = z.number().min(0).max(100);
const zValue = z.number().finite().min(0).max(1e10);
/** This-period work may be negative (a correction to an earlier application). */
const zAmount = z.number().finite().min(-1e10).max(1e10);
type Ctx = Parameters<typeof requireJobModule>[0];
type Database = Awaited<ReturnType<typeof db>>;
/** The database or a transaction on it: enough to read and lock. */
type Reader = Pick<Database, "select">;

/** Dollar amounts on a job: financial access to see them, edit rights on the job as well to change them. */
async function canRead(ctx: Ctx, projectId: number) {
  return requireJobModule(ctx, projectId, "project.financials");
}
async function canWrite(ctx: Ctx, projectId: number) {
  const security = await canRead(ctx, projectId);
  if (!can(security, "project.edit", projectId))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Missing privilege: project.edit",
    });
  return security;
}

async function loadJob(d: Database, projectId: number) {
  const lines = sortSovLines(
    (
      await d.select().from(sovLines).where(eq(sovLines.projectId, projectId))
    ).map(line => ({ ...line, section: line.section as SovSection }))
  );
  const apps = await d
    .select()
    .from(payApps)
    .where(eq(payApps.projectId, projectId))
    .orderBy(payApps.number);
  const entries = apps.length
    ? await d
        .select()
        .from(payAppLines)
        .where(
          inArray(
            payAppLines.payAppId,
            apps.map(app => app.id)
          )
        )
    : [];
  const inputs: PayAppInput[] = apps.map(app => ({
    id: app.id,
    number: app.number,
    retainagePct: app.retainagePct,
    storedRetainagePct: app.storedRetainagePct,
    entries: entries
      .filter(entry => entry.payAppId === app.id)
      .map(entry => ({
        sovLineId: entry.sovLineId,
        thisPeriod: entry.thisPeriod,
        stored: entry.stored,
      })),
  }));
  const lineInputs: SovLineInput[] = lines.map(line => ({
    id: line.id,
    section: line.section,
    itemNo: line.itemNo,
    description: line.description,
    scheduledValue: line.scheduledValue,
  }));
  return { lines, apps, inputs, lineInputs };
}

async function appOr404(d: Reader, payAppId: number) {
  const [app] = await d
    .select()
    .from(payApps)
    .where(eq(payApps.id, payAppId))
    .limit(1);
  if (!app) notFound("Pay application");
  return app;
}

/**
 * Fingerprint of a pay application as it was opened: its header, its status, every line's this-period and
 * stored amounts, and the scheduled values it bills against. A save or status change made from an older
 * copy is refused, so two people cannot overwrite each other's billing or mark submitted figures nobody saw.
 */
async function payAppStamp(d: Reader, app: typeof payApps.$inferSelect) {
  const [lines, schedule] = await Promise.all([
    d
      .select({
        sovLineId: payAppLines.sovLineId,
        thisPeriod: payAppLines.thisPeriod,
        stored: payAppLines.stored,
      })
      .from(payAppLines)
      .where(eq(payAppLines.payAppId, app.id)),
    d
      .select({ id: sovLines.id, scheduledValue: sovLines.scheduledValue })
      .from(sovLines)
      .where(eq(sovLines.projectId, app.projectId)),
  ]);
  return decisionStamp({
    periodTo: app.periodTo,
    applicationDate: app.applicationDate,
    retainagePct: app.retainagePct,
    storedRetainagePct: app.storedRetainagePct,
    notes: app.notes,
    status: app.status,
    lines: lines
      .filter(l => l.thisPeriod !== 0 || l.stored !== 0)
      .sort((a, b) => a.sovLineId - b.sovLineId)
      .map(l => [l.sovLineId, l.thisPeriod, l.stored]),
    schedule: schedule
      .sort((a, b) => a.id - b.id)
      .map(l => [l.id, l.scheduledValue]),
  });
}

/** Locks the application row, then checks it is still what the person opened. */
async function lockAsSeen(d: Reader, payAppId: number, stamp: string) {
  const [app] = await d
    .select()
    .from(payApps)
    .where(eq(payApps.id, payAppId))
    .limit(1)
    .for("update");
  if (!app) notFound("Pay application");
  assertItemAsSeen(await payAppStamp(d, app), stamp);
  return app;
}

async function nextItemNo(d: Database, projectId: number, section: SovSection) {
  const [row] = await d
    .select({ max: sql<number>`coalesce(max(${sovLines.itemNo}), 0)` })
    .from(sovLines)
    .where(
      and(eq(sovLines.projectId, projectId), eq(sovLines.section, section))
    );
  return Number(row?.max ?? 0) + 1;
}

export const sovRouter = router({
  /** The job's schedule of values, how it compares with the contract, and its pay applications. */
  get: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      const security = await canRead(ctx, input.projectId);
      const project = await getProjectOr404(input.projectId);
      const d = await db();
      const { lines, apps, inputs, lineInputs } = await loadJob(
        d,
        input.projectId
      );
      const changeOrders = await changeOrderTotals(input.projectId);
      const latest = apps.at(-1);
      const latestSheet = latest
        ? computePayApp(lineInputs, inputs, latest.id)
        : null;
      const billed = new Map(
        latestSheet?.rows.map(row => [row.sovLineId, row]) ?? []
      );
      const base = round2(
        lines
          .filter(line => line.section === "base")
          .reduce((total, line) => total + line.scheduledValue, 0)
      );
      const co = round2(
        lines
          .filter(line => line.section === "change_order")
          .reduce((total, line) => total + line.scheduledValue, 0)
      );
      return {
        canEdit: can(security, "project.edit", input.projectId),
        contractValue: project.contractValue,
        approvedChangeOrders: round2(changeOrders.coApproved),
        retainagePct: project.retainagePct,
        totals: { base, changeOrder: co, total: round2(base + co) },
        lines: lines.map(line => ({
          id: line.id,
          section: line.section,
          itemNo: line.itemNo,
          description: line.description,
          scheduledValue: line.scheduledValue,
          billedToDate: billed.get(line.id)?.totalToDate ?? 0,
          pct: billed.get(line.id)?.pct ?? (line.scheduledValue ? 0 : null),
        })),
        apps: apps
          .map(app => {
            const summary = computePayApp(lineInputs, inputs, app.id).summary;
            return {
              id: app.id,
              number: app.number,
              periodTo: app.periodTo,
              applicationDate: app.applicationDate,
              status: app.status as "draft" | "submitted",
              completedAndStored: summary.completedAndStored,
              retainage: summary.retainage,
              currentPaymentDue: summary.currentPaymentDue,
              isLatest: app.id === latest?.id,
            };
          })
          .reverse(),
      };
    }),

  saveLine: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        id: zId.optional(),
        section: zSection,
        itemNo: z.number().int().min(1).max(9999).optional(),
        description: zText(300).min(1),
        scheduledValue: zValue,
      })
    )
    .mutation(async ({ ctx, input }) => {
      await canWrite(ctx, input.projectId);
      const d = await db();
      const scheduledValue = round2(input.scheduledValue);
      if (input.id) {
        const [line] = await d
          .select()
          .from(sovLines)
          .where(eq(sovLines.id, input.id))
          .limit(1);
        if (!line || line.projectId !== input.projectId) notFound("SOV line");
        await d
          .update(sovLines)
          .set({
            section: input.section,
            itemNo: input.itemNo ?? line.itemNo,
            description: input.description,
            scheduledValue,
          })
          .where(eq(sovLines.id, line.id));
        if (line.scheduledValue !== scheduledValue) {
          await logActivity(ctx, {
            projectId: input.projectId,
            entityType: "sov",
            entityId: line.id,
            action: "updated",
            summary: `SOV line "${input.description}": scheduled value ${line.scheduledValue} → ${scheduledValue}`,
          });
        }
        return { id: line.id };
      }
      const itemNo =
        input.itemNo ?? (await nextItemNo(d, input.projectId, input.section));
      const [result] = await d.insert(sovLines).values({
        projectId: input.projectId,
        section: input.section,
        itemNo,
        description: input.description,
        scheduledValue,
      });
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "sov",
        entityId: result.insertId,
        action: "created",
        summary: `SOV line added: ${input.description} (${scheduledValue})`,
      });
      return { id: result.insertId };
    }),

  /** Several lines at once (pasted from a spreadsheet). Numbered after the lines already in the section. */
  addLines: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        section: zSection,
        lines: z
          .array(
            z.object({ description: zText(300).min(1), scheduledValue: zValue })
          )
          .min(1)
          .max(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await canWrite(ctx, input.projectId);
      const d = await db();
      const start = await nextItemNo(d, input.projectId, input.section);
      await d.insert(sovLines).values(
        input.lines.map((line, index) => ({
          projectId: input.projectId,
          section: input.section,
          itemNo: start + index,
          description: line.description,
          scheduledValue: round2(line.scheduledValue),
        }))
      );
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "sov",
        entityId: input.projectId,
        action: "created",
        summary: `${input.lines.length} SOV line(s) added`,
      });
      return { added: input.lines.length };
    }),

  deleteLine: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [line] = await d
        .select()
        .from(sovLines)
        .where(eq(sovLines.id, input.id))
        .limit(1);
      if (!line) notFound("SOV line");
      await canWrite(ctx, line.projectId);
      const [billed] = await d
        .select({ count: sql<number>`count(*)` })
        .from(payAppLines)
        .where(
          and(
            eq(payAppLines.sovLineId, line.id),
            sql`(${payAppLines.thisPeriod} <> 0 or ${payAppLines.stored} <> 0)`
          )
        );
      if (Number(billed?.count ?? 0) > 0)
        bad(
          "This line has been billed on a pay application. Set its scheduled value instead of deleting it."
        );
      await d.delete(payAppLines).where(eq(payAppLines.sovLineId, line.id));
      await d.delete(sovLines).where(eq(sovLines.id, line.id));
      await logActivity(ctx, {
        projectId: line.projectId,
        entityType: "sov",
        entityId: line.id,
        action: "deleted",
        summary: `SOV line removed: ${line.description} (${line.scheduledValue})`,
      });
      return { ok: true };
    }),

  createApp: protectedProcedure
    .input(
      z.object({ projectId: zId, periodTo: zDay, applicationDate: zDayOpt })
    )
    .mutation(async ({ ctx, input }) => {
      await canWrite(ctx, input.projectId);
      const project = await getProjectOr404(input.projectId);
      const d = await db();
      const [lineCount] = await d
        .select({ count: sql<number>`count(*)` })
        .from(sovLines)
        .where(eq(sovLines.projectId, input.projectId));
      if (!Number(lineCount?.count ?? 0))
        bad("Add the schedule of values before starting a pay application.");
      const [last] = await d
        .select()
        .from(payApps)
        .where(eq(payApps.projectId, input.projectId))
        .orderBy(desc(payApps.number))
        .limit(1);
      // Column D of a new application is everything before it; an open draft underneath would keep moving it.
      if (last && last.status !== "submitted")
        bad(
          `Application no. ${last.number} is still a draft. Mark it submitted or delete it first.`
        );
      const number = (last?.number ?? 0) + 1;
      const [result] = await d.insert(payApps).values({
        projectId: input.projectId,
        number,
        periodTo: input.periodTo,
        applicationDate: input.applicationDate ?? null,
        // Carry the rate from the last application; the first one starts at the job's retainage.
        retainagePct: last?.retainagePct ?? project.retainagePct,
        storedRetainagePct: last?.storedRetainagePct ?? 0,
        createdBy: ctx.user.id,
      });
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "pay_app",
        entityId: result.insertId,
        action: "created",
        summary: `Pay application no. ${number} started, period to ${input.periodTo}`,
      });
      return { id: result.insertId, number };
    }),

  /** One application: header, continuation sheet and summary. */
  app: protectedProcedure
    .input(z.object({ payAppId: zId }))
    .query(async ({ ctx, input }) => {
      const d = await db();
      const app = await appOr404(d, input.payAppId);
      const security = await canRead(ctx, app.projectId);
      const { apps, inputs, lineInputs } = await loadJob(d, app.projectId);
      return {
        app: {
          id: app.id,
          projectId: app.projectId,
          number: app.number,
          periodTo: app.periodTo,
          applicationDate: app.applicationDate,
          status: app.status as "draft" | "submitted",
          retainagePct: app.retainagePct,
          storedRetainagePct: app.storedRetainagePct,
          notes: app.notes,
          isLatest: apps.at(-1)?.id === app.id,
          stamp: await payAppStamp(d, app),
        },
        canEdit: can(security, "project.edit", app.projectId),
        sheet: computePayApp(lineInputs, inputs, app.id),
      };
    }),

  saveApp: protectedProcedure
    .input(
      z.object({
        payAppId: zId,
        periodTo: zDay.optional(),
        applicationDate: zDayOpt,
        retainagePct: zPct.optional(),
        storedRetainagePct: zPct.optional(),
        notes: zText(1000).nullable().optional(),
        entries: z
          .array(
            z.object({ sovLineId: zId, thisPeriod: zAmount, stored: zValue })
          )
          .max(500)
          .optional(),
        /** The application as it was opened. */
        stamp: z.string().min(1).max(64),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const app = await appOr404(d, input.payAppId);
      await canWrite(ctx, app.projectId);
      if (app.status !== "draft")
        bad("This application is marked submitted. Reopen it to make changes.");
      const header = {
        ...(input.periodTo !== undefined ? { periodTo: input.periodTo } : {}),
        ...(input.applicationDate !== undefined
          ? { applicationDate: input.applicationDate }
          : {}),
        ...(input.retainagePct !== undefined
          ? { retainagePct: input.retainagePct }
          : {}),
        ...(input.storedRetainagePct !== undefined
          ? { storedRetainagePct: input.storedRetainagePct }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
      };
      const entries = input.entries ?? [];
      if (entries.length) {
        const ids = Array.from(new Set(entries.map(entry => entry.sovLineId)));
        if (ids.length !== entries.length) bad("A line appears twice.");
        const owned = await d
          .select({ id: sovLines.id })
          .from(sovLines)
          .where(
            and(
              eq(sovLines.projectId, app.projectId),
              inArray(sovLines.id, ids)
            )
          );
        if (owned.length !== ids.length)
          bad("A line does not belong to this job's schedule of values.");
      }
      const stamp = await d.transaction(async tx => {
        const locked = await lockAsSeen(tx, app.id, input.stamp);
        if (locked.status !== "draft")
          bad(
            "This application is marked submitted. Reopen it to make changes."
          );
        if (Object.keys(header).length)
          await tx.update(payApps).set(header).where(eq(payApps.id, app.id));
        for (const entry of entries) {
          const values = {
            thisPeriod: round2(entry.thisPeriod),
            stored: round2(entry.stored),
          };
          await tx
            .insert(payAppLines)
            .values({ payAppId: app.id, sovLineId: entry.sovLineId, ...values })
            .onDuplicateKeyUpdate({ set: values });
        }
        return payAppStamp(tx, await appOr404(tx, app.id));
      });
      return { ok: true, stamp };
    }),

  setStatus: protectedProcedure
    .input(
      z.object({
        payAppId: zId,
        status: z.enum(["draft", "submitted"]),
        /** The application as it was opened: never mark submitted figures nobody saw. */
        stamp: z.string().min(1).max(64),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const initial = await appOr404(d, input.payAppId);
      await canWrite(ctx, initial.projectId);
      if (initial.status === input.status) return { ok: true };
      await d.transaction(async tx => {
        const app = await lockAsSeen(tx, input.payAppId, input.stamp);
        if (app.status === input.status) return;
        if (input.status === "draft") {
          const [last] = await tx
            .select()
            .from(payApps)
            .where(eq(payApps.projectId, app.projectId))
            .orderBy(desc(payApps.number))
            .limit(1);
          if (last.id !== app.id)
            bad(
              `Only the latest application (no. ${last.number}) can be reopened; later ones are built on this one.`
            );
        }
        await tx
          .update(payApps)
          .set(
            input.status === "submitted"
              ? {
                  status: "submitted",
                  submittedBy: ctx.user.id,
                  submittedAt: new Date(),
                }
              : { status: "draft", submittedBy: null, submittedAt: null }
          )
          .where(eq(payApps.id, app.id));
      });
      const app = initial;
      await logActivity(ctx, {
        projectId: app.projectId,
        entityType: "pay_app",
        entityId: app.id,
        action: input.status === "submitted" ? "submitted" : "reopened",
        summary: `Pay application no. ${app.number} ${input.status === "submitted" ? "marked submitted" : "reopened"}`,
      });
      return { ok: true };
    }),

  deleteApp: protectedProcedure
    .input(z.object({ payAppId: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const app = await appOr404(d, input.payAppId);
      await canWrite(ctx, app.projectId);
      if (app.status !== "draft")
        bad("Reopen the application before deleting it.");
      const [last] = await d
        .select()
        .from(payApps)
        .where(eq(payApps.projectId, app.projectId))
        .orderBy(desc(payApps.number))
        .limit(1);
      if (last.id !== app.id)
        bad("Only the latest application can be deleted.");
      await d.transaction(async tx => {
        await tx.delete(payAppLines).where(eq(payAppLines.payAppId, app.id));
        await tx.delete(payApps).where(eq(payApps.id, app.id));
      });
      await logActivity(ctx, {
        projectId: app.projectId,
        entityType: "pay_app",
        entityId: app.id,
        action: "deleted",
        summary: `Pay application no. ${app.number} deleted`,
      });
      return { ok: true };
    }),
});
