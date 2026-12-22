import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { z } from "zod";
import {
  expenseCodes,
  expenseReports,
  expenses,
  projects,
  users,
} from "../../drizzle/schema";
import {
  PAID_METHODS,
  reportChecks,
  reportNumber,
  reportOpen,
  reportState,
  reportTotals,
  type PaidMethod,
} from "@shared/expenseReports";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { effectivePrivileges } from "../security/access";
import { sec } from "../security/guard";
import { expenseStamp } from "../services/decisionStamp";
import { orgToday } from "../services/calendars";
import { emit, logActivity, notify, notifyUsers } from "../services/events";
import { bad, notFound, zDay, zId, zText } from "./_util";

type Ctx = Parameters<typeof sec>[0];
type Report = typeof expenseReports.$inferSelect;
type Expense = typeof expenses.$inferSelect;
type Tx = Parameters<
  Parameters<Awaited<ReturnType<typeof db>>["transaction"]>[0]
>[0];

const editable = (state: string) => state === "saved" || state === "rejected";
const day = (at: Date) => at.toISOString().slice(0, 10);

/** Which jobs' expenses the caller may see, and pay back, when the report is someone else's. */
async function reviewer(ctx: Ctx) {
  const s = await sec(ctx);
  const privs = (projectId: number) => effectivePrivileges(s, projectId);
  return {
    isAdmin: s.isAdmin,
    sees: (projectId: number) =>
      s.isAdmin ||
      privs(projectId).has("expense.approve") ||
      privs(projectId).has("project.financials"),
    pays: (projectId: number) =>
      s.isAdmin || privs(projectId).has("project.financials"),
    decides: (projectId: number) =>
      s.isAdmin || privs(projectId).has("expense.approve"),
  };
}

/** The caller's own report and its expenses, both locked so nothing moves between the check and the change. */
async function lockOwn(tx: Tx, userId: number, id: number) {
  const [report] = await tx
    .select()
    .from(expenseReports)
    .where(eq(expenseReports.id, id))
    .for("update");
  if (!report || report.userId !== userId) notFound("Expense report");
  const lines = await tx
    .select()
    .from(expenses)
    .where(eq(expenses.reportId, id))
    .for("update");
  return { report, lines };
}
function assertOpen(report: Report, lines: Expense[]) {
  if (!reportOpen(report, lines))
    bad(`${reportNumber(report.id)} is submitted. It can no longer change.`);
}

/** Puts expenses on a report: the caller's own, and on no other report. */
async function addLines(
  tx: Tx,
  userId: number,
  reportId: number,
  ids: number[]
) {
  if (!ids.length) return;
  const unique = Array.from(new Set(ids));
  const rows = await tx
    .select()
    .from(expenses)
    .where(inArray(expenses.id, unique))
    .for("update");
  if (rows.length !== unique.length || rows.some(row => row.userId !== userId))
    bad("You can only add your own expenses");
  const taken = rows.find(row => row.reportId && row.reportId !== reportId);
  if (taken) bad(`An expense is already on ${reportNumber(taken.reportId!)}`);
  await tx
    .update(expenses)
    .set({ reportId })
    .where(inArray(expenses.id, unique));
}

const summary = (report: Report, lines: Expense[]) => ({
  ...report,
  number: reportNumber(report.id),
  state: reportState(report, lines),
  lineCount: lines.length,
  totals: reportTotals(lines, report.advance),
});

async function linesOf(reportIds: number[]) {
  if (!reportIds.length) return new Map<number, Expense[]>();
  const d = await db();
  const rows = await d
    .select()
    .from(expenses)
    .where(inArray(expenses.reportId, reportIds));
  const by = new Map<number, Expense[]>();
  for (const row of rows)
    by.set(row.reportId!, [...(by.get(row.reportId!) ?? []), row]);
  return by;
}

const head = z.object({
  title: zText(160).min(1, "Give the report a title"),
  purpose: zText(500).nullable().optional(),
  periodStart: zDay,
  periodEnd: zDay,
  advance: z.number().min(0).max(1_000_000).default(0),
});

export const expenseReportsRouter = router({
  /** The caller's own reports, newest first. */
  mine: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const reports = await d
      .select()
      .from(expenseReports)
      .where(eq(expenseReports.userId, ctx.user.id))
      .orderBy(desc(expenseReports.id))
      .limit(500);
    const lines = await linesOf(reports.map(r => r.id));
    return reports.map(r => summary(r, lines.get(r.id) ?? []));
  }),

  /** One report: whole for its owner; someone else sees only the expenses on jobs they review. */
  get: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const d = await db();
      const [found] = await d
        .select({ report: expenseReports, ownerName: users.name })
        .from(expenseReports)
        .innerJoin(users, eq(users.id, expenseReports.userId))
        .where(eq(expenseReports.id, input.id))
        .limit(1);
      if (!found) notFound("Expense report");
      const { report, ownerName } = found;
      const approver = alias(users, "approver");
      const all = await d
        .select({
          e: expenses,
          projectName: projects.name,
          projectCode: projects.code,
          codeName: expenseCodes.name,
          approvedByName: approver.name,
        })
        .from(expenses)
        .innerJoin(projects, eq(projects.id, expenses.projectId))
        .leftJoin(expenseCodes, eq(expenseCodes.id, expenses.expenseCodeId))
        .leftJoin(approver, eq(approver.id, expenses.approvedBy))
        .where(eq(expenses.reportId, input.id))
        .orderBy(expenses.expenseDate, expenses.id);
      const own = report.userId === ctx.user.id;
      const can = await reviewer(ctx);
      const rows = own ? all : all.filter(r => can.sees(r.e.projectId));
      // A draft is its owner's business until it is sent in.
      if (!own && !can.isAdmin && (!rows.length || !report.submittedAt))
        notFound("Expense report");
      const whole = rows.length === all.length;
      const every = all.map(r => r.e);
      const state = reportState(report, every);
      const dates = rows.map(r => r.e.expenseDate).sort();
      const others = dates.length
        ? await d
            .select({
              expenseDate: expenses.expenseDate,
              amount: expenses.amount,
              vendor: expenses.vendor,
              projectId: expenses.projectId,
            })
            .from(expenses)
            .where(
              and(
                eq(expenses.userId, report.userId),
                or(isNull(expenses.reportId), ne(expenses.reportId, report.id)),
                gte(expenses.expenseDate, dates[0]),
                lte(expenses.expenseDate, dates[dates.length - 1])
              )
            )
        : [];
      const [payer] = report.paidBy
        ? await d
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, report.paidBy))
            .limit(1)
        : [];
      return {
        ...report,
        number: reportNumber(report.id),
        // The advance settles the whole report: it means nothing beside part of it.
        advance: whole ? report.advance : 0,
        ownerName,
        paidByName: payer?.name ?? null,
        state,
        lines: rows.map(r => ({
          ...r.e,
          codeName: r.codeName,
          projectName: r.projectName,
          projectCode: r.projectCode,
          approvedByName: r.approvedByName,
          /** Sent back with a decision, so nobody approves what they did not see. */
          stamp: expenseStamp(r.e),
          canDecide:
            r.e.state === "submitted" &&
            (!own || can.isAdmin) &&
            can.decides(r.e.projectId),
        })),
        /** Expenses on jobs the caller does not review. */
        hidden: all.length - rows.length,
        totals: reportTotals(
          rows.map(r => r.e),
          whole ? report.advance : 0
        ),
        checks: reportChecks(
          report,
          rows.map(r => ({ ...r.e, codeName: r.codeName })),
          report.submittedAt ? day(report.submittedAt) : await orgToday(),
          own ? others : others.filter(o => can.sees(o.projectId))
        ),
        can: {
          edit: own && reportOpen(report, every),
          remove:
            own &&
            state !== "paid" &&
            (!report.submittedAt || every.every(e => editable(e.state))),
          pay:
            (state === "approved" || state === "paid") &&
            (!own || can.isAdmin) &&
            every.every(e => can.pays(e.projectId)),
        },
      };
    }),

  save: protectedProcedure
    .input(
      head.extend({
        id: zId.optional(),
        /** Expenses to put on it, with a new report or an open one. */
        expenseIds: z.array(zId).max(500).default([]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (input.periodEnd < input.periodStart)
        bad("The report's end date is before its start date");
      const { id, expenseIds, ...rest } = input;
      const values = { ...rest, purpose: rest.purpose || null };
      const d = await db();
      const saved = await d.transaction(async tx => {
        if (id) {
          const { report, lines } = await lockOwn(tx, ctx.user.id, id);
          assertOpen(report, lines);
          await tx
            .update(expenseReports)
            .set(values)
            .where(eq(expenseReports.id, id));
          await addLines(tx, ctx.user.id, id, expenseIds);
          return id;
        }
        const [{ id: made }] = await tx
          .insert(expenseReports)
          .values({ ...values, userId: ctx.user.id })
          .$returningId();
        await addLines(tx, ctx.user.id, made, expenseIds);
        return made;
      });
      return { id: saved };
    }),

  addExpenses: protectedProcedure
    .input(z.object({ id: zId, expenseIds: z.array(zId).min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      await d.transaction(async tx => {
        const { report, lines } = await lockOwn(tx, ctx.user.id, input.id);
        assertOpen(report, lines);
        await addLines(tx, ctx.user.id, input.id, input.expenseIds);
      });
      return { ok: true };
    }),

  /** Takes an expense off the report. The expense itself stays in the register. */
  removeExpense: protectedProcedure
    .input(z.object({ id: zId, expenseId: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      await d.transaction(async tx => {
        const { report, lines } = await lockOwn(tx, ctx.user.id, input.id);
        assertOpen(report, lines);
        const line = lines.find(l => l.id === input.expenseId);
        if (!line) bad("That expense is not on this report");
        if (report.submittedAt && !editable(line.state))
          bad("An expense under review or approved stays on the report");
        await tx
          .update(expenses)
          .set({ reportId: null })
          .where(eq(expenses.id, line.id));
      });
      return { ok: true };
    }),

  /** Sends the report in: every expense not yet submitted goes to its job's approvers. */
  submit: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const { report, lines, sent } = await d.transaction(async tx => {
        const { report, lines } = await lockOwn(tx, ctx.user.id, input.id);
        assertOpen(report, lines);
        if (!lines.length) bad("Add an expense before submitting");
        const sent = lines.filter(l => editable(l.state));
        if (sent.length)
          await tx
            .update(expenses)
            .set({ state: "submitted", rejectReason: null })
            .where(
              inArray(
                expenses.id,
                sent.map(l => l.id)
              )
            );
        await tx
          .update(expenseReports)
          .set({ submittedAt: new Date() })
          .where(eq(expenseReports.id, input.id));
        return { report, lines, sent };
      });
      if (sent.length) {
        const pms = await d
          .select({ managerId: projects.managerId })
          .from(projects)
          .where(
            inArray(
              projects.id,
              Array.from(new Set(sent.map(l => l.projectId)))
            )
          );
        await notify(
          ctx,
          Array.from(new Set(pms.map(p => p.managerId))),
          {
            title: `${reportNumber(report.id)} submitted by ${ctx.user.name ?? "user"}`,
            body: report.title,
            link: `/expenses/reports/${report.id}`,
          },
          "approval"
        );
      }
      for (const l of sent)
        await emit(ctx, "expense", "update", {
          id: l.id,
          projectId: l.projectId,
          state: "submitted",
        });
      return { count: lines.length };
    }),

  /** Deletes the report only. Its expenses go back to the register. */
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      await d.transaction(async tx => {
        const { report, lines } = await lockOwn(tx, ctx.user.id, input.id);
        assertOpen(report, lines);
        if (report.submittedAt && lines.some(l => !editable(l.state)))
          bad("A report with expenses under review or approved is kept");
        await tx
          .update(expenses)
          .set({ reportId: null })
          .where(eq(expenses.reportId, input.id));
        await tx.delete(expenseReports).where(eq(expenseReports.id, input.id));
      });
      return { ok: true };
    }),

  /** Accounting's queue: approved and not paid back, on jobs whose money the caller handles. */
  toPay: protectedProcedure
    .input(
      z.object({ paid: z.boolean().default(false) }).default({ paid: false })
    )
    .query(async ({ ctx, input }) => {
      const d = await db();
      const can = await reviewer(ctx);
      const reports = await d
        .select({ report: expenseReports, ownerName: users.name })
        .from(expenseReports)
        .innerJoin(users, eq(users.id, expenseReports.userId))
        .where(
          and(
            isNotNull(expenseReports.submittedAt),
            input.paid
              ? isNotNull(expenseReports.paidOn)
              : isNull(expenseReports.paidOn)
          )
        )
        .orderBy(desc(expenseReports.id))
        .limit(500);
      const lines = await linesOf(reports.map(r => r.report.id));
      return reports.flatMap(({ report, ownerName }) => {
        const own = lines.get(report.id) ?? [];
        if (!own.length || !own.every(l => can.pays(l.projectId))) return [];
        const row = summary(report, own);
        if (!input.paid && row.state !== "approved") return [];
        return [{ ...row, ownerName, mine: report.userId === ctx.user.id }];
      });
    }),

  markPaid: protectedProcedure
    .input(
      z.object({
        id: zId,
        paidOn: zDay,
        method: z.enum(
          Object.keys(PAID_METHODS) as [PaidMethod, ...PaidMethod[]]
        ),
        ref: zText(80).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const report = await changePayment(ctx, input.id, "approved", {
        paidOn: input.paidOn,
        paidMethod: input.method,
        paidRef: input.ref || null,
        paidBy: ctx.user.id,
      });
      await logActivity(ctx, {
        projectId: null,
        entityType: "expenseReport",
        entityId: report.id,
        action: "update",
        summary: `marked expense report ${reportNumber(report.id)} reimbursed (${PAID_METHODS[input.method]}${input.ref ? ` ${input.ref}` : ""})`,
      });
      if (report.userId !== ctx.user.id)
        await notifyUsers(
          [report.userId],
          {
            title: `${reportNumber(report.id)} was reimbursed`,
            body: report.title,
            link: `/expenses/reports/${report.id}`,
          },
          "approval",
          ctx.user
        );
      return { ok: true };
    }),

  /** For a payment recorded by mistake. */
  undoPaid: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const report = await changePayment(ctx, input.id, "paid", {
        paidOn: null,
        paidMethod: null,
        paidRef: null,
        paidBy: null,
      });
      await logActivity(ctx, {
        projectId: null,
        entityType: "expenseReport",
        entityId: report.id,
        action: "update",
        summary: `took back the reimbursement of expense report ${reportNumber(report.id)}`,
      });
      return { ok: true };
    }),
});

async function changePayment(
  ctx: Ctx,
  id: number,
  from: "approved" | "paid",
  set: Pick<Report, "paidOn" | "paidMethod" | "paidRef" | "paidBy">
) {
  const can = await reviewer(ctx);
  const d = await db();
  return d.transaction(async tx => {
    const [report] = await tx
      .select()
      .from(expenseReports)
      .where(eq(expenseReports.id, id))
      .for("update");
    const lines = report
      ? await tx
          .select()
          .from(expenses)
          .where(eq(expenses.reportId, id))
          .for("update")
      : [];
    if (!report || !lines.length || !lines.every(l => can.pays(l.projectId)))
      notFound("Expense report");
    if (report.userId === ctx.user.id && !can.isAdmin)
      bad("You cannot reimburse your own expense report");
    if (reportState(report, lines) !== from)
      bad(
        from === "approved"
          ? "Only an approved report can be marked reimbursed"
          : "This report is not marked reimbursed"
      );
    await tx.update(expenseReports).set(set).where(eq(expenseReports.id, id));
    return report;
  });
}
