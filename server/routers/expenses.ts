import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  expenseCodes,
  expenseReports,
  expenses,
  projects,
  users,
} from "../../drizzle/schema";
import {
  isExpenseUnit,
  reportNumber,
  reportOpen,
  unitAmount,
} from "@shared/expenseReports";
import { protectedProcedure, router } from "../_core/trpc";
import {
  assertDecidedAsSeen,
  expenseStamp,
  seenRows,
} from "../services/decisionStamp";
import { db } from "../db";
import { effectivePrivileges } from "../security/access";
import { hasJobModuleAccess, requirePriv, sec } from "../security/guard";
import { emit, notify } from "../services/events";
import { recomputeProject } from "../services/recompute";
import { storagePut } from "../storage";
import { bad, zDay, zId, zText } from "./_util";

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

/** The report a new or changed expense goes on: the person's own, and still open. */
async function assertOpenReport(userId: number, reportId: number) {
  const d = await db();
  const [report] = await d
    .select()
    .from(expenseReports)
    .where(eq(expenseReports.id, reportId))
    .limit(1);
  if (!report || report.userId !== userId) bad("Expense report not found");
  const lines = await d
    .select({ state: expenses.state })
    .from(expenses)
    .where(eq(expenses.reportId, reportId));
  if (!reportOpen(report, lines))
    bad(`${reportNumber(reportId)} is submitted. It can no longer change.`);
}

export const expensesRouter = router({
  mine: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    return d
      .select({
        e: expenses,
        projectName: projects.name,
        projectCode: projects.code,
        codeName: expenseCodes.name,
      })
      .from(expenses)
      .innerJoin(projects, eq(projects.id, expenses.projectId))
      .leftJoin(expenseCodes, eq(expenseCodes.id, expenses.expenseCodeId))
      .where(eq(expenses.userId, ctx.user.id))
      .orderBy(desc(expenses.expenseDate))
      .limit(500);
  }),

  byProject: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requirePriv(ctx, "project.financials", input.projectId);
      const d = await db();
      return d
        .select({
          e: expenses,
          userName: users.name,
          codeName: expenseCodes.name,
        })
        .from(expenses)
        .innerJoin(users, eq(users.id, expenses.userId))
        .leftJoin(expenseCodes, eq(expenseCodes.id, expenses.expenseCodeId))
        .where(eq(expenses.projectId, input.projectId))
        .orderBy(desc(expenses.expenseDate));
    }),

  save: protectedProcedure
    .input(
      z.object({
        id: zId.optional(),
        projectId: zId,
        expenseCodeId: zId.nullable().optional(),
        expenseDate: zDay,
        description: zText(500).nullable().optional(),
        vendor: zText(200).nullable().optional(),
        /** Dollars. Left out when a code counts miles or days: `quantity` times the rate is used. */
        amount: z.number().positive().max(10_000_000).optional(),
        quantity: z.number().positive().max(100_000).nullable().optional(),
        /** Used only when the code has no rate of its own. */
        unitRate: z.number().positive().max(100_000).nullable().optional(),
        paidWith: z.enum(["personal", "company"]).optional(),
        noReceiptReason: zText(300).nullable().optional(),
        reportId: zId.optional(),
        billable: z.boolean().optional(),
        costable: z.boolean().optional(),
        receipt: z
          .object({
            fileName: zText(255).min(1),
            mimeType: zText(128),
            base64: z.string(),
          })
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requirePriv(ctx, "project.view", input.projectId);
      const d = await db();
      const code = input.expenseCodeId
        ? (
            await d
              .select()
              .from(expenseCodes)
              .where(eq(expenseCodes.id, input.expenseCodeId))
              .limit(1)
          )[0]
        : undefined;
      if (input.expenseCodeId && !code) bad("Expense code not found");
      const [row] = input.id
        ? await d
            .select()
            .from(expenses)
            .where(eq(expenses.id, input.id))
            .limit(1)
        : [];
      if (input.id) {
        if (!row || row.userId !== ctx.user.id) bad("Expense not found");
        if (row.state !== "saved" && row.state !== "rejected")
          bad("Submitted expenses cannot be edited");
      } else if (input.reportId)
        await assertOpenReport(ctx.user.id, input.reportId);
      // Miles and days: the code's rate decides the dollars, so nobody types their own mileage rate.
      const counted =
        code && isExpenseUnit(code.unit) && input.quantity
          ? { unit: code.unit, quantity: input.quantity }
          : null;
      let unitRate: number | null = null;
      let amount = input.amount;
      if (counted) {
        // A line keeps the rate it was entered at: a rate that changes in January is not applied to December.
        const kept =
          row?.expenseCodeId === code!.id && row.unit === code!.unit
            ? row.unitRate
            : null;
        unitRate =
          code!.rate != null
            ? (kept ?? code!.rate)
            : (input.unitRate ?? kept ?? null);
        if (!unitRate) bad(`Enter the rate per ${counted.unit}`);
        amount = unitAmount(counted.quantity, unitRate);
      }
      if (!amount || amount < 0.01) bad("Enter an amount");
      if (amount > 10_000_000) bad("Amount is too large");
      let receiptUrl: string | undefined;
      if (input.receipt) {
        const buf = Buffer.from(input.receipt.base64, "base64");
        if (buf.length > MAX_RECEIPT_BYTES)
          bad("Receipt must be 10 MB or smaller");
        const safe = input.receipt.fileName.replace(/[^\w.-]+/g, "_");
        const put = await storagePut(
          `receipts/${input.projectId}/${Date.now()}_${safe}`,
          buf,
          input.receipt.mimeType
        );
        receiptUrl = put.url;
      }
      const values = {
        projectId: input.projectId,
        expenseCodeId: input.expenseCodeId ?? null,
        expenseDate: input.expenseDate,
        description: input.description ?? null,
        vendor: input.vendor ?? null,
        amount,
        quantity: counted?.quantity ?? null,
        unit: counted?.unit ?? null,
        unitRate,
        paidWith: input.paidWith ?? row?.paidWith ?? "personal",
        ...(input.noReceiptReason !== undefined
          ? { noReceiptReason: input.noReceiptReason || null }
          : {}),
        billable: input.billable ?? code?.billable ?? true,
        costable: input.costable ?? code?.costable ?? true,
        ...(receiptUrl ? { receiptUrl } : {}),
      };
      if (input.id) {
        // Still editable at the moment of the change: it may have been submitted in between.
        await d
          .update(expenses)
          .set({ ...values, state: "saved", rejectReason: null })
          .where(
            and(
              eq(expenses.id, input.id),
              inArray(expenses.state, ["saved", "rejected"])
            )
          );
        await emit(ctx, "expense", "update", {
          id: input.id,
          ...values,
          state: "saved",
        });
        return { id: input.id };
      }
      const [{ id }] = await d
        .insert(expenses)
        .values({
          ...values,
          userId: ctx.user.id,
          reportId: input.reportId ?? null,
        })
        .$returningId();
      await emit(ctx, "expense", "add", {
        id,
        projectId: input.projectId,
        amount,
      });
      return { id };
    }),

  submit: protectedProcedure
    .input(z.object({ ids: z.array(zId).min(1) }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const rows = await d
        .select()
        .from(expenses)
        .where(inArray(expenses.id, input.ids));
      for (const r of rows) {
        if (r.userId !== ctx.user.id)
          bad("You can only submit your own expenses");
        if (r.state !== "saved" && r.state !== "rejected")
          bad("Some expenses are already submitted");
        if (r.reportId)
          bad(
            `An expense is on ${reportNumber(r.reportId)}. Submit the report instead.`
          );
      }
      await d
        .update(expenses)
        .set({ state: "submitted" })
        .where(
          inArray(
            expenses.id,
            rows.map(r => r.id)
          )
        );
      const pms = await d
        .select({ managerId: projects.managerId })
        .from(projects)
        .where(
          inArray(projects.id, Array.from(new Set(rows.map(r => r.projectId))))
        );
      await notify(
        ctx,
        pms.map(p => p.managerId),
        {
          title: `Expenses submitted by ${ctx.user.name ?? "user"}`,
          link: "/approvals?tab=expenses",
        },
        "approval"
      );
      for (const r of rows)
        await emit(ctx, "expense", "update", {
          id: r.id,
          projectId: r.projectId,
          state: "submitted",
        });
      return { count: rows.length };
    }),

  approvals: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const s = await sec(ctx);
    if (!hasJobModuleAccess(s)) return [];
    const pids: number[] = [];
    s.projectWorkspace.forEach((_w, pid) => {
      if (effectivePrivileges(s, pid).has("expense.approve")) pids.push(pid);
    });
    if (!pids.length) return [];
    return d
      .select({
        e: expenses,
        userName: users.name,
        projectName: projects.name,
        projectCode: projects.code,
        codeName: expenseCodes.name,
      })
      .from(expenses)
      .innerJoin(users, eq(users.id, expenses.userId))
      .innerJoin(projects, eq(projects.id, expenses.projectId))
      .leftJoin(expenseCodes, eq(expenseCodes.id, expenses.expenseCodeId))
      .where(
        and(eq(expenses.state, "submitted"), inArray(expenses.projectId, pids))
      )
      .then(list => list.map(r => ({ ...r, stamp: expenseStamp(r.e) })));
  }),

  /** Accounting queue; financial privilege is required on each returned job. */
  approved: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const s = await sec(ctx);
    const pids: number[] = [];
    s.projectWorkspace.forEach((_workspace, pid) => {
      if (effectivePrivileges(s, pid).has("project.financials")) pids.push(pid);
    });
    if (!pids.length) return [];
    return d
      .select({
        e: expenses,
        userName: users.name,
        projectName: projects.name,
        projectCode: projects.code,
        codeName: expenseCodes.name,
      })
      .from(expenses)
      .innerJoin(users, eq(users.id, expenses.userId))
      .innerJoin(projects, eq(projects.id, expenses.projectId))
      .leftJoin(expenseCodes, eq(expenseCodes.id, expenses.expenseCodeId))
      .where(
        and(eq(expenses.state, "approved"), inArray(expenses.projectId, pids))
      )
      .then(list => list.map(r => ({ ...r, stamp: expenseStamp(r.e) })));
  }),

  decide: protectedProcedure
    .input(
      z.object({
        ids: z.array(zId).min(1).max(5000),
        action: z.enum(["approve", "reject", "invoice"]),
        reason: z.string().max(500).optional(),
        /** Each expense as the approver saw it; required to approve or reject. */
        seen: seenRows.optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (input.action === "reject" && !input.reason?.trim())
        bad("A reason is required to reject an expense");
      if (input.action !== "invoice" && !input.seen)
        bad(
          "Reload the list before deciding: the expenses as shown are missing"
        );
      const d = await db();
      const s = await sec(ctx);
      // Checked and changed under one lock: an expense edited or decided by someone else in between is
      // never approved on the strength of the earlier check.
      const decided = await d.transaction(async tx => {
        const rows = await tx
          .select()
          .from(expenses)
          .where(inArray(expenses.id, input.ids))
          .for("update");
        if (rows.length !== new Set(input.ids).size) bad("Expense not found");
        if (input.seen)
          assertDecidedAsSeen(
            rows.map(r => ({ id: r.id, stamp: expenseStamp(r) })),
            input.seen
          );
        for (const r of rows) {
          const privs = effectivePrivileges(s, r.projectId);
          if (input.action === "invoice") {
            if (r.state !== "approved")
              bad("Only approved expenses can be invoiced");
            if (!privs.has("project.financials"))
              bad("Missing privilege: project.financials");
          } else {
            if (r.state !== "submitted")
              bad("Only submitted expenses can be approved or rejected");
            if (!privs.has("expense.approve"))
              bad("Missing privilege: expense.approve");
            if (r.userId === ctx.user.id && ctx.user.role !== "admin")
              bad("You cannot approve your own expenses");
          }
        }
        const now = new Date();
        const set =
          input.action === "approve"
            ? {
                state: "approved",
                approvedBy: ctx.user.id,
                approvedAt: now,
                rejectReason: null,
              }
            : input.action === "reject"
              ? { state: "rejected", rejectReason: input.reason ?? null }
              : { state: "invoiced" };
        await tx
          .update(expenses)
          .set(set)
          .where(
            inArray(
              expenses.id,
              rows.map(r => r.id)
            )
          );
        return { rows, set };
      });
      const { rows, set } = decided;
      if (input.action !== "invoice") {
        await notify(
          ctx,
          Array.from(new Set(rows.map(r => r.userId))),
          {
            title:
              input.action === "approve"
                ? "Your expense was approved"
                : "Your expense was rejected",
            body: input.reason,
            link:
              rows[0]?.reportId &&
              rows.every(r => r.reportId === rows[0].reportId)
                ? `/expenses/reports/${rows[0].reportId}`
                : "/expenses",
          },
          "approval"
        );
      }
      for (const pid of Array.from(new Set(rows.map(r => r.projectId))))
        await recomputeProject(pid);
      for (const r of rows)
        await emit(ctx, "expense", "update", {
          id: r.id,
          projectId: r.projectId,
          ...set,
        });
      return { count: rows.length };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [row] = await d
        .select()
        .from(expenses)
        .where(eq(expenses.id, input.id))
        .limit(1);
      if (!row) return { ok: true };
      if (row.userId !== ctx.user.id)
        bad("You can only delete your own expenses");
      if (row.state !== "saved" && row.state !== "rejected")
        bad("Submitted expenses cannot be deleted");
      await d.delete(expenses).where(eq(expenses.id, input.id));
      await emit(ctx, "expense", "delete", {
        id: row.id,
        projectId: row.projectId,
      });
      return { ok: true };
    }),
});
