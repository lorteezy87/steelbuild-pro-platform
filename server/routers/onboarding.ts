import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { eq, asc, and, ne, notLike, or, isNull } from "drizzle-orm";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import { db } from "../db";
import {
  settings,
  projects,
  users,
  dailyReports,
  tenantInvitations,
} from "../../drizzle/schema";
import { getSetting } from "../bootstrap";
import { sharedHosting } from "../tenancy";
import { COMPANY_PROFILE_DEFAULTS } from "../../shared/company";
import {
  INVITE_COOKIE,
  INVITE_ROLES,
  checkInvite,
  createInvite,
  emailInvite,
  approveInvite,
  revokeInvite,
  requireInvitations,
} from "../services/invitations";
import {
  EXAMPLE_JOB_CODE,
  exampleJob,
  loadExampleJob,
  removeExampleJob,
} from "../services/exampleJob";
const idInput = z.object({ id: z.number().int().positive() });
export const onboardingRouter = router({
  /** The removable example job (services/exampleJob.ts), if this company has loaded it. */
  exampleJob: adminProcedure.query(async () => ({
    projectId: (await exampleJob())?.projectId ?? null,
  })),
  loadExampleJob: adminProcedure.mutation(async ({ ctx }) => {
    try {
      return await loadExampleJob(ctx.user);
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          error instanceof Error
            ? error.message
            : "The example job could not be created.",
      });
    }
  }),
  removeExampleJob: adminProcedure.mutation(({ ctx }) => removeExampleJob(ctx)),
  status: adminProcedure.query(async () => {
    const d = await db();
    const [org, configured, firstProject, team, report] = await Promise.all([
      getSetting<{ name: string; timezone: string }>("org", {
        name: "",
        timezone: "America/Phoenix",
      }),
      getSetting<boolean>("onboarding_profile_complete", false),
      d
        .select({ id: projects.id })
        .from(projects)
        // The example job is not the company's first job.
        .where(or(isNull(projects.code), ne(projects.code, EXAMPLE_JOB_CODE)))
        .orderBy(asc(projects.id))
        .limit(1),
      d
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.isActive, true),
            ne(users.accessType, "passive"),
            notLike(users.openId, "local:%")
          )
        )
        .limit(2),
      d
        .select({ id: dailyReports.id })
        .from(dailyReports)
        .where(eq(dailyReports.status, "approved"))
        .limit(1),
    ]);
    return {
      profile: { name: org.name, timezone: org.timezone },
      checklist: {
        profile: configured,
        project: !!firstProject.length,
        team: team.length > 1,
        dailyReport: !!report.length,
      },
      firstProjectId: firstProject[0]?.id ?? null,
      billingEnabled: false as const,
      invitationsEnabled: sharedHosting(),
    };
  }),
  saveProfile: adminProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(200),
        timezone: z
          .string()
          .max(100)
          .refine(value => {
            try {
              new Intl.DateTimeFormat("en", { timeZone: value });
              return true;
            } catch {
              return false;
            }
          }, "Choose a valid IANA timezone"),
      })
    )
    .mutation(async ({ input }) => {
      await (
        await db()
      ).transaction(async tx => {
        // Lock both existing settings to avoid replacing unrelated profile fields.
        const rows = await tx
          .select()
          .from(settings)
          .where(eq(settings.key, "org"))
          .for("update");
        const company = await tx
          .select()
          .from(settings)
          .where(eq(settings.key, "company_profile"))
          .for("update");
        const values = [
          {
            key: "org",
            value: { ...((rows[0]?.value ?? {}) as object), ...input },
          },
          {
            key: "company_profile",
            value: {
              ...COMPANY_PROFILE_DEFAULTS,
              ...((company[0]?.value ?? {}) as object),
              name: input.name,
            },
          },
          { key: "onboarding_profile_complete", value: true },
        ];
        for (const row of values)
          await tx
            .insert(settings)
            .values(row)
            .onDuplicateKeyUpdate({ set: { value: row.value } });
      });
      return { ok: true };
    }),
  beginJoin: publicProcedure
    .input(z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) }))
    .mutation(async ({ ctx, input }) => {
      await checkInvite(input.token);
      ctx.res.cookie(INVITE_COOKIE, input.token, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: 15 * 60 * 1000,
      });
      ctx.res.setHeader("Cache-Control", "no-store");
      return { ok: true };
    }),
  invitations: router({
    list: adminProcedure.query(async () => {
      if (!sharedHosting()) return [];
      requireInvitations();
      const rows = await (await db())
        .select()
        .from(tenantInvitations)
        .orderBy(asc(tenantInvitations.id));
      return rows.map(({ tokenHash, ...row }) => ({
        ...row,
        status:
          ["pending", "claimed"].includes(row.status) &&
          row.expiresAt <= new Date()
            ? "expired"
            : row.status,
      }));
    }),
    create: adminProcedure
      .input(
        z.object({
          email: z.string().trim().email().max(320),
          roleKey: z.enum(INVITE_ROLES),
          projectId: z.number().int().positive(),
          expiresInDays: z.number().int().min(1).max(14).default(7),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const invite = await createInvite(ctx.user.id, input);
        const org = await getSetting<{ name: string }>("org", { name: "" });
        const emailed = await emailInvite({
          host: ctx.req.headers.host,
          email: input.email,
          joinPath: invite.joinPath,
          expiresAt: invite.expiresAt,
          companyName: org.name,
        });
        return { ...invite, emailed };
      }),
    approve: adminProcedure
      .input(idInput.extend({ confirmedOpenId: z.string().min(1).max(64) }))
      .mutation(({ ctx, input }) =>
        approveInvite(ctx.user.id, input.id, input.confirmedOpenId)
      ),
    revoke: adminProcedure
      .input(idInput)
      .mutation(({ ctx, input }) => revokeInvite(ctx.user.id, input.id)),
  }),
});
