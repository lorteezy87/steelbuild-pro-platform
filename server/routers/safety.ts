import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  certInput,
  certKindLabel,
  certStatus,
  daysLeft,
  jhaProblems,
  safetyFormInput,
  type CertStatus,
  type SafetyFormKind,
} from "@shared/safety";
import {
  certifications,
  dailyReportCrew,
  dailyReports,
  safetyFormSignatures,
  safetyForms,
  tasks,
  users,
} from "../../drizzle/schema";
import { addCalendarDays } from "../engine/calendar";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { can, type SecurityData } from "../security/access";
import { hasJobModuleAccess, requireJobModule, sec } from "../security/guard";
import { orgToday } from "../services/calendars";
import { zDay, zId, zText } from "./_util";

/**
 * Field safety: JHAs and toolbox talks with crew sign-in, per job, and the crew's certification cards.
 *
 * Who:
 * - Safety forms: anyone who may create daily reports on the job (the foreman) writes, signs crew in and marks
 *   them done; anyone who can see the job reads them. A done form is read-only; reopening it takes daily report
 *   approval on the job.
 * - Certifications: whoever keeps crew records (an admin, or anyone who approves time or writes daily reports on
 *   a job) records and sees everyone's cards. Everyone else sees their own.
 */

const notFound = (what: string) =>
  new TRPCError({ code: "NOT_FOUND", message: `${what} not found.` });
const bad = (message: string) =>
  new TRPCError({ code: "BAD_REQUEST", message });

export function keepsCerts(s: SecurityData) {
  return (
    hasJobModuleAccess(s) &&
    (s.isAdmin ||
      Array.from(s.projectWorkspace.keys()).some(
        id => can(s, "time.approve", id) || can(s, "dailyreport.create", id)
      ))
  );
}

type CertRow = typeof certifications.$inferSelect;
function certOut(c: CertRow & { userName: string | null }, today: string) {
  const status: CertStatus = certStatus(c.expiresOn, today);
  return {
    id: c.id,
    userId: c.userId,
    userName: c.userName ?? `User ${c.userId}`,
    kind: c.kind,
    label: c.kind === "other" && c.name ? c.name : certKindLabel(c.kind),
    name: c.name,
    number: c.number,
    issuer: c.issuer,
    issuedOn: c.issuedOn,
    expiresOn: c.expiresOn,
    status,
    daysLeft: c.expiresOn ? daysLeft(c.expiresOn, today) : null,
  };
}

async function certRows(userIds: number[] | null) {
  const d = await db();
  return d
    .select({
      c: certifications,
      userName: users.name,
      isActive: users.isActive,
    })
    .from(certifications)
    .innerJoin(users, eq(users.id, certifications.userId))
    .where(userIds ? inArray(certifications.userId, userIds) : undefined)
    .orderBy(asc(users.name), asc(certifications.expiresOn));
}

/** Cards that are expired or expire soon, for the people given (null: everyone active). */
export async function expiringCerts(userIds: number[] | null, today: string) {
  if (userIds && !userIds.length) return [];
  const rows = await certRows(userIds);
  return rows
    .filter(r => r.isActive)
    .map(r => certOut({ ...r.c, userName: r.userName }, today))
    .filter(c => c.status === "expired" || c.status === "expiring");
}

async function loadForm(id: number) {
  const d = await db();
  const [row] = await d
    .select()
    .from(safetyForms)
    .where(eq(safetyForms.id, id))
    .limit(1);
  if (!row) throw notFound("Safety form");
  return row;
}

function assertDraft(form: { status: string }) {
  if (form.status !== "draft")
    throw bad(
      "This form is done and locked. Reopen it to change it (daily report approvers only)."
    );
}

const certsRouter = router({
  list: protectedProcedure
    .input(z.object({ userId: zId.optional() }).optional())
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      const today = await orgToday();
      const keeper = keepsCerts(s);
      const only = keeper
        ? input?.userId
          ? [input.userId]
          : null
        : [ctx.user.id];
      const rows = await certRows(only);
      return {
        canEdit: keeper,
        certs: rows
          .filter(r => r.isActive || only)
          .map(r => certOut({ ...r.c, userName: r.userName }, today)),
      };
    }),
  /** Expired and soon-expiring cards: everyone's for a crew-record keeper, else the caller's own. */
  expiring: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx);
    return expiringCerts(
      keepsCerts(s) ? null : [ctx.user.id],
      await orgToday()
    );
  }),
  save: protectedProcedure.input(certInput).mutation(async ({ ctx, input }) => {
    const s = await sec(ctx);
    if (!keepsCerts(s))
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          "Certifications are recorded by admins, project managers and foremen.",
      });
    if (input.kind === "other" && !input.name)
      throw bad("Name the certification.");
    if (input.issuedOn && input.expiresOn && input.expiresOn < input.issuedOn)
      throw bad("The expiry date is before the issue date.");
    const d = await db();
    const [person] = await d
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);
    if (!person) throw notFound("Person");
    const values = {
      userId: input.userId,
      kind: input.kind,
      name: input.name,
      number: input.number,
      issuer: input.issuer,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
      updatedBy: ctx.user.id,
    };
    if (input.id) {
      const [had] = await d
        .select({ id: certifications.id })
        .from(certifications)
        .where(eq(certifications.id, input.id))
        .limit(1);
      if (!had) throw notFound("Certification");
      await d
        .update(certifications)
        .set(values)
        .where(eq(certifications.id, input.id));
      return { id: input.id };
    }
    const [res] = await d
      .insert(certifications)
      .values({ ...values, createdBy: ctx.user.id });
    return { id: Number(res.insertId) };
  }),
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const s = await sec(ctx);
      if (!keepsCerts(s))
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Certifications are removed by admins, project managers and foremen.",
        });
      const d = await db();
      await d.delete(certifications).where(eq(certifications.id, input.id));
      return { ok: true };
    }),
});

const formsRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      const s = await requireJobModule(ctx, input.projectId, "project.view");
      const d = await db();
      const rows = await d
        .select({
          f: safetyForms,
          taskName: tasks.name,
          leaderName: users.name,
          signed: sql<number>`(select count(*) from ${safetyFormSignatures} where ${safetyFormSignatures.formId} = ${safetyForms.id})`,
        })
        .from(safetyForms)
        .leftJoin(tasks, eq(tasks.id, safetyForms.taskId))
        .leftJoin(users, eq(users.id, safetyForms.leaderId))
        .where(eq(safetyForms.projectId, input.projectId))
        .orderBy(desc(safetyForms.formDate), desc(safetyForms.id))
        .limit(300);
      return {
        canWrite: can(s, "dailyreport.create", input.projectId),
        today: await orgToday(),
        forms: rows.map(r => ({
          id: r.f.id,
          kind: r.f.kind as SafetyFormKind,
          formDate: r.f.formDate,
          title: r.f.title,
          status: r.f.status as "draft" | "done",
          taskName: r.taskName ?? null,
          leaderName: r.leaderName ?? null,
          signed: Number(r.signed),
        })),
      };
    }),
  get: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const form = await loadForm(input.id);
      const s = await requireJobModule(ctx, form.projectId, "project.view");
      const d = await db();
      const today = await orgToday();
      const sigs = await d
        .select()
        .from(safetyFormSignatures)
        .where(eq(safetyFormSignatures.formId, form.id))
        .orderBy(
          asc(safetyFormSignatures.signedAt),
          asc(safetyFormSignatures.id)
        );
      const people = sigs
        .map(x => x.userId)
        .filter((x): x is number => x != null);
      // Expired cards of the people signed in: the foreman sees them before the crew goes up.
      const lapsed = (await expiringCerts(people, form.formDate)).filter(
        c => c.status === "expired"
      );
      // People on this job's daily reports in the last two weeks: who to sign in first.
      const recent = await d
        .selectDistinct({ userId: dailyReportCrew.userId })
        .from(dailyReportCrew)
        .innerJoin(dailyReports, eq(dailyReports.id, dailyReportCrew.reportId))
        .where(
          and(
            eq(dailyReports.projectId, form.projectId),
            gte(dailyReports.reportDate, addCalendarDays(today, -14))
          )
        );
      const [leader] = form.leaderId
        ? await d
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, form.leaderId))
            .limit(1)
        : [];
      return {
        form: {
          ...form,
          kind: form.kind as SafetyFormKind,
          status: form.status as "draft" | "done",
          notes: form.notes ?? "",
          stopWork: form.stopWork ?? "",
          leaderName: leader?.name ?? null,
        },
        signatures: sigs.map(x => ({
          id: x.id,
          userId: x.userId,
          name: x.name,
          company: x.company,
          signedAt: x.signedAt,
          expired: lapsed
            .filter(c => c.userId === x.userId)
            .map(c => ({ label: c.label, expiresOn: c.expiresOn })),
        })),
        recentCrew: recent
          .map(r => r.userId)
          .filter((x): x is number => x != null),
        canWrite: can(s, "dailyreport.create", form.projectId),
        canReopen: can(s, "dailyreport.approve", form.projectId),
        problems: jhaProblems({
          kind: form.kind as SafetyFormKind,
          steps: form.steps,
          ppe: form.ppe,
          notes: form.notes ?? "",
        }),
      };
    }),
  save: protectedProcedure
    .input(safetyFormInput)
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      const d = await db();
      if (input.taskId) {
        const [t] = await d
          .select({ projectId: tasks.projectId })
          .from(tasks)
          .where(eq(tasks.id, input.taskId))
          .limit(1);
        if (t?.projectId !== input.projectId)
          throw bad("That sequence is not on this job.");
      }
      const values = {
        kind: input.kind,
        formDate: input.formDate,
        title: input.title,
        taskId: input.taskId,
        location: input.location,
        notes: input.notes,
        steps: input.steps.filter(x => x.step || x.hazards || x.controls),
        ppe: input.ppe,
        permits: input.permits,
        stopWork: input.stopWork,
        updatedBy: ctx.user.id,
      };
      if (input.id) {
        const form = await loadForm(input.id);
        if (form.projectId !== input.projectId)
          throw bad("This form belongs to another job.");
        assertDraft(form);
        await d
          .update(safetyForms)
          .set(values)
          .where(eq(safetyForms.id, input.id));
        return { id: input.id };
      }
      const [res] = await d.insert(safetyForms).values({
        ...values,
        projectId: input.projectId,
        status: "draft",
        leaderId: ctx.user.id,
        createdBy: ctx.user.id,
      });
      return { id: Number(res.insertId) };
    }),
  /** Start today's form from an earlier one: same steps, PPE and talking points, no signatures. */
  copy: protectedProcedure
    .input(z.object({ id: zId, formDate: zDay.optional() }))
    .mutation(async ({ ctx, input }) => {
      const from = await loadForm(input.id);
      await requireJobModule(ctx, from.projectId, "dailyreport.create");
      const d = await db();
      const [res] = await d.insert(safetyForms).values({
        projectId: from.projectId,
        kind: from.kind,
        formDate: input.formDate ?? (await orgToday()),
        title: from.title,
        taskId: from.taskId,
        location: from.location,
        notes: from.notes,
        steps: from.steps,
        ppe: from.ppe,
        permits: from.permits,
        stopWork: from.stopWork,
        status: "draft",
        leaderId: ctx.user.id,
        createdBy: ctx.user.id,
        updatedBy: ctx.user.id,
      });
      return { id: Number(res.insertId) };
    }),
  /** Sign a crew member (userId) or a visitor (name, company) in. Signing twice is a no-op. */
  sign: protectedProcedure
    .input(
      z
        .object({
          formId: zId,
          userId: zId.optional(),
          name: zText(128).optional(),
          company: zText(128).default(""),
        })
        .refine(x => x.userId || x.name, "Pick a person or type a name.")
    )
    .mutation(async ({ ctx, input }) => {
      const form = await loadForm(input.formId);
      await requireJobModule(ctx, form.projectId, "dailyreport.create");
      assertDraft(form);
      const d = await db();
      let name = input.name ?? "";
      if (input.userId) {
        const [u] = await d
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, input.userId))
          .limit(1);
        if (!u) throw notFound("Person");
        name = u.name ?? `User ${input.userId}`;
        const [had] = await d
          .select({ id: safetyFormSignatures.id })
          .from(safetyFormSignatures)
          .where(
            and(
              eq(safetyFormSignatures.formId, form.id),
              eq(safetyFormSignatures.userId, input.userId)
            )
          )
          .limit(1);
        if (had) return { id: had.id };
      }
      if (!name.trim()) throw bad("Type the person's name.");
      const [res] = await d.insert(safetyFormSignatures).values({
        formId: form.id,
        userId: input.userId ?? null,
        name: name.trim(),
        company: input.company,
        signedBy: ctx.user.id,
      });
      return { id: Number(res.insertId) };
    }),
  unsign: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [sig] = await d
        .select()
        .from(safetyFormSignatures)
        .where(eq(safetyFormSignatures.id, input.id))
        .limit(1);
      if (!sig) throw notFound("Signature");
      const form = await loadForm(sig.formId);
      await requireJobModule(ctx, form.projectId, "dailyreport.create");
      assertDraft(form);
      await d
        .delete(safetyFormSignatures)
        .where(eq(safetyFormSignatures.id, input.id));
      return { ok: true };
    }),
  complete: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const form = await loadForm(input.id);
      await requireJobModule(ctx, form.projectId, "dailyreport.create");
      assertDraft(form);
      const problems = jhaProblems({
        kind: form.kind as SafetyFormKind,
        steps: form.steps,
        ppe: form.ppe,
        notes: form.notes ?? "",
      });
      if (problems.length) throw bad(problems[0]);
      const d = await db();
      const [{ n }] = await d
        .select({ n: sql<number>`count(*)` })
        .from(safetyFormSignatures)
        .where(eq(safetyFormSignatures.formId, form.id));
      if (!Number(n)) throw bad("Sign the crew in before you mark it done.");
      await d
        .update(safetyForms)
        .set({
          status: "done",
          completedAt: new Date(),
          updatedBy: ctx.user.id,
        })
        .where(eq(safetyForms.id, form.id));
      return { ok: true };
    }),
  reopen: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const form = await loadForm(input.id);
      await requireJobModule(ctx, form.projectId, "dailyreport.approve");
      const d = await db();
      await d
        .update(safetyForms)
        .set({ status: "draft", completedAt: null, updatedBy: ctx.user.id })
        .where(eq(safetyForms.id, form.id));
      return { ok: true };
    }),
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const form = await loadForm(input.id);
      const s = await requireJobModule(
        ctx,
        form.projectId,
        "dailyreport.create"
      );
      assertDraft(form);
      if (
        form.createdBy !== ctx.user.id &&
        !can(s, "dailyreport.approve", form.projectId)
      )
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only the person who started this form can delete it.",
        });
      const d = await db();
      await d.delete(safetyForms).where(eq(safetyForms.id, form.id));
      return { ok: true };
    }),
});

export const safetyRouter = router({
  certs: certsRouter,
  forms: formsRouter,
});
