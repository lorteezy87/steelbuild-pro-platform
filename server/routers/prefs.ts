import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { projects, settings, userPrefs, users } from "../../drizzle/schema";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import {
  loadCompanyDefaults,
  loadPrefsRow,
  PREF_DEFAULTS_KEY,
} from "../services/prefs";
import { db } from "../db";
import { visibleProjects } from "../security/guard";
import { boardsRouter } from "./boards";
import {
  mergeOverrides,
  PREFS_SECTIONS,
  prefsPatchSchema,
  resetOverrides,
  resolvePrefs,
  sanitizeOverrides,
  type PrefsPatch,
  type PrefsSection,
} from "@shared/prefs";

async function snapshot(userId: number) {
  const [row, company] = await Promise.all([
    loadPrefsRow(userId),
    loadCompanyDefaults(),
  ]);
  const overrides = sanitizeOverrides(row?.prefs ?? {});
  return {
    prefs: resolvePrefs(company, overrides),
    overrides,
    companyDefaults: resolvePrefs(company, {}),
    version: row?.version ?? 0,
  };
}

const isDuplicate = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "ER_DUP_ENTRY" || err?.cause?.code === "ER_DUP_ENTRY";
};

/**
 * Write new sparse overrides with optimistic concurrency. Patches merge leaf by
 * leaf, so on a concurrent write we re-read and re-apply instead of failing.
 */
async function writeOverrides(
  userId: number,
  change: (current: PrefsPatch) => PrefsPatch
) {
  const d = await db();
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await loadPrefsRow(userId);
    const next = change(sanitizeOverrides(row?.prefs ?? {}));
    if (!row) {
      try {
        await d
          .insert(userPrefs)
          .values({
            userId,
            prefs: next as Record<string, unknown>,
            version: 1,
          });
        return;
      } catch (e) {
        if (isDuplicate(e)) continue; // created concurrently: retry as an update
        throw e;
      }
    }
    const [res] = await d
      .update(userPrefs)
      .set({ prefs: next as Record<string, unknown>, version: row.version + 1 })
      .where(
        and(eq(userPrefs.userId, userId), eq(userPrefs.version, row.version))
      );
    if (res.affectedRows === 1) return;
  }
  throw new TRPCError({
    code: "CONFLICT",
    message: "Settings were changed in another window. Reload and try again.",
  });
}

const sectionInput = z.enum(
  PREFS_SECTIONS as [PrefsSection, ...PrefsSection[]]
);

/** Personal settings and company defaults (owner: settings module). */
export const prefsRouter = router({
  /** Effective settings, the user's own overrides, the company defaults and the row version. */
  get: protectedProcedure.query(({ ctx }) => snapshot(ctx.user.id)),

  /** Reuse the dashboard router's sharing/access policy; only expose visible jobs. */
  homeChoices: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const visible = new Set(await visibleProjects(ctx));
    const [allJobs, dashboards] = await Promise.all([
      d
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects),
      boardsRouter.createCaller(ctx).list(),
    ]);
    return { jobs: allJobs.filter(j => visible.has(j.id)), dashboards };
  }),
  profile: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const [person] = await d
      .select({ phone: users.phone, title: users.title })
      .from(users)
      .where(eq(users.id, ctx.user.id))
      .limit(1);
    return person ?? { phone: null, title: null };
  }),
  updateProfile: protectedProcedure
    .input(
      z
        .object({
          phone: z.string().trim().max(64).optional(),
          title: z.string().trim().max(128).optional(),
        })
        .strict()
    )
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      if (Object.keys(input).length)
        await d.update(users).set(input).where(eq(users.id, ctx.user.id));
      return { ok: true };
    }),

  /** Merge a sparse change into the user's overrides. */
  update: protectedProcedure
    .input(z.object({ patch: prefsPatchSchema }))
    .mutation(async ({ ctx, input }) => {
      const patch = input.patch;
      if (
        patch.home?.pinnedJobIds ||
        patch.home?.startPage?.startsWith("/jobs/")
      ) {
        const visible = new Set(await visibleProjects(ctx));
        if (patch.home.pinnedJobIds)
          patch.home.pinnedJobIds = [
            ...new Set(patch.home.pinnedJobIds),
          ].filter(id => visible.has(id));
        if (
          patch.home.startPage?.startsWith("/jobs/") &&
          !visible.has(Number(patch.home.startPage.slice(6)))
        )
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "This job is unavailable",
          });
      }
      if (patch.home?.startPage?.startsWith("/dashboards/")) {
        const boards = await boardsRouter.createCaller(ctx).list();
        if (!boards.some(b => patch.home?.startPage === `/dashboards/${b.id}`))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "This dashboard is unavailable",
          });
      }
      await writeOverrides(ctx.user.id, cur => mergeOverrides(cur, patch));
      return snapshot(ctx.user.id);
    }),

  /** "Reset to company defaults" for one section, or everything when omitted. */
  reset: protectedProcedure
    .input(z.object({ section: sectionInput.optional() }))
    .mutation(async ({ ctx, input }) => {
      await writeOverrides(ctx.user.id, cur =>
        resetOverrides(cur, input.section)
      );
      return snapshot(ctx.user.id);
    }),

  /** Admin → User defaults: what users inherit until they override a setting. */
  companyDefaults: adminProcedure.query(async () => {
    const company = await loadCompanyDefaults();
    return { overrides: company, prefs: resolvePrefs(company, {}) };
  }),
  saveCompanyDefaults: adminProcedure
    .input(
      z.object({
        defaults: prefsPatchSchema,
        patch: prefsPatchSchema.optional(),
        resetSection: sectionInput.optional(),
      })
    )
    .mutation(async ({ input }) => {
      const d = await db();
      return d.transaction(async tx => {
        await tx
          .insert(settings)
          .ignore()
          .values({ key: PREF_DEFAULTS_KEY, value: {} });
        const [row] = await tx
          .select()
          .from(settings)
          .where(eq(settings.key, PREF_DEFAULTS_KEY))
          .for("update");
        const current = sanitizeOverrides(row?.value);
        const next = input.resetSection
          ? resetOverrides(current, input.resetSection)
          : input.patch
            ? mergeOverrides(current, input.patch)
            : input.defaults;
        // Legacy defaults-only callers retain replacement semantics. New controls merge locked leaves.
        const clean = sanitizeOverrides({ ...next, defaultViews: undefined });
        if (clean.home) delete clean.home.pinnedJobIds;
        await tx
          .update(settings)
          .set({ value: clean })
          .where(eq(settings.key, PREF_DEFAULTS_KEY));
        return { overrides: clean, prefs: resolvePrefs(clean, {}) };
      });
    }),
});
