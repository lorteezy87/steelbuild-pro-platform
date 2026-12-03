import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import {
  procoreConnections,
  procoreLinks,
  procoreOauthStates,
  procoreRecords,
  users,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { parseState } from "../services/procore/callback";
import {
  authorizeUrl,
  exchangeCode,
  procoreGet,
  procoreList,
  ProcoreError,
  revokeToken,
} from "../services/procore/client";
import { procoreConfig } from "../services/procore/config";
import { PROCORE_KINDS, procoreRecordUrl } from "../services/procore/records";
import {
  forgetProjects,
  SyncRefused,
  syncProject,
} from "../services/procore/sync";
import {
  accessTokenFor,
  readTokens,
  saveTokens,
} from "../services/procore/tokens";
import { currentTenant, sharedHosting } from "../tenancy";
import { MAX_IMPORT_ROWS } from "@shared/procoreImport";
import { bad, zId } from "./_util";
import { seatKindOf } from "@shared/plans";
import { TRPCError } from "@trpc/server";
import type { User } from "../../drizzle/schema";

/**
 * Procore records stay with office staff. They are copied with the Procore access of the person who linked
 * the job, so showing them to every field sign-in on the job would widen who sees the GC's RFIs and
 * submittals well past what Procore allows.
 */
function officeOnly(user: User) {
  if (seatKindOf(user) !== "office")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Procore records are available to office staff on the job.",
    });
}

const importText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .transform(v => v?.replace(/\s+/g, " ").trim() || null);
const STATE_MINUTES = 10;
const hash = (v: string) => createHash("sha256").update(v).digest("hex");

function config() {
  const c = procoreConfig();
  if (!c) bad("Procore is not set up on this server yet.");
  return c;
}
/** Procore's own message is safe to show; anything else is not passed on. */
const explain = (error: unknown): never =>
  bad(
    error instanceof ProcoreError
      ? error.message
      : "Procore could not be reached. Try again in a few minutes."
  );

type Named = { id?: number; name?: string };
const named = (rows: Named[]) =>
  rows
    .filter(
      (r): r is { id: number; name?: string } =>
        typeof r.id === "number" && r.id > 0
    )
    .map(r => ({ id: r.id, name: String(r.name ?? r.id).slice(0, 255) }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** Read-only link to Procore: each person connects their own Procore sign-in and sees only what Procore lets them see. */
export const procoreRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => {
    const c = procoreConfig();
    if (!c)
      return {
        available: false,
        connected: false,
        login: null,
        sandbox: false,
      };
    const mine = await readTokens(ctx.user.id);
    return {
      available: true,
      connected: !!mine,
      login: mine?.row.procoreLogin ?? null,
      sandbox: c.sandbox,
    };
  }),

  /** Start connecting: returns Procore's sign-in address for the browser to open. */
  begin: protectedProcedure.mutation(async ({ ctx }) => {
    const c = config();
    const d = await db();
    await d
      .delete(procoreOauthStates)
      .where(
        lt(
          procoreOauthStates.createdAt,
          new Date(Date.now() - STATE_MINUTES * 60_000)
        )
      );
    const nonce = randomBytes(32).toString("base64url");
    await d.insert(procoreOauthStates).values({
      userId: ctx.user.id,
      stateHash: hash(nonce),
      // Stamped by the same clock that later judges the ten minutes.
      createdAt: new Date(),
    });
    const company = sharedHosting() ? currentTenant()?.id : null;
    return { url: authorizeUrl(c, company ? `${company}.${nonce}` : nonce) };
  }),

  /** Finish connecting with the code Procore sent back. The state must be one this same person started. */
  finish: protectedProcedure
    .input(
      z.object({ code: z.string().min(8).max(512), state: z.string().max(200) })
    )
    .mutation(async ({ ctx, input }) => {
      const c = config();
      const state = parseState(input.state);
      if (!state) bad("This Procore sign-in link is not valid. Start again.");
      const d = await db();
      const [started] = await d
        .select()
        .from(procoreOauthStates)
        .where(
          and(
            eq(procoreOauthStates.stateHash, hash(state.nonce)),
            eq(procoreOauthStates.userId, ctx.user.id)
          )
        )
        .limit(1);
      if (
        !started ||
        started.createdAt.getTime() < Date.now() - STATE_MINUTES * 60_000
      )
        bad("This Procore sign-in has expired. Start again.");
      // One use: a replayed link finds nothing.
      await d
        .delete(procoreOauthStates)
        .where(eq(procoreOauthStates.id, started.id));
      try {
        const tokens = await exchangeCode(c, input.code);
        const me = await procoreGet<{ login?: string }>(
          c,
          tokens.accessToken,
          "/rest/v1.0/me"
        ).catch(() => null);
        const login =
          typeof me?.login === "string" ? me.login.slice(0, 320) : null;
        await saveTokens(ctx.user.id, tokens, login);
        return { login };
      } catch (error) {
        return explain(error);
      }
    }),

  /** Disconnect: Procore is told to forget the sign-in, and everything copied through it is removed. */
  disconnect: protectedProcedure.mutation(async ({ ctx }) => {
    const c = procoreConfig();
    const mine = await readTokens(ctx.user.id);
    if (c && mine) await revokeToken(c, mine.tokens.refreshToken);
    const d = await db();
    const linked = await d
      .select({ projectId: procoreLinks.projectId })
      .from(procoreLinks)
      .where(eq(procoreLinks.linkedByUserId, ctx.user.id));
    await forgetProjects(linked.map(l => l.projectId));
    await d
      .delete(procoreConnections)
      .where(eq(procoreConnections.userId, ctx.user.id));
    return { unlinkedJobs: linked.length };
  }),

  companies: protectedProcedure.query(async ({ ctx }) => {
    const c = config();
    try {
      const token = await accessTokenFor(c, ctx.user.id);
      const { rows } = await procoreList<Named>(
        c,
        token,
        "/rest/v1.0/companies"
      );
      return named(rows);
    } catch (error) {
      return explain(error);
    }
  }),

  projects: protectedProcedure
    .input(z.object({ companyId: zId }))
    .query(async ({ ctx, input }) => {
      const c = config();
      try {
        const token = await accessTokenFor(c, ctx.user.id);
        const { rows } = await procoreList<Named>(
          c,
          token,
          "/rest/v1.0/projects",
          {
            companyId: input.companyId,
            query: { company_id: String(input.companyId) },
          }
        );
        return named(rows);
      } catch (error) {
        return explain(error);
      }
    }),

  /** The job's link and its copied records. */
  job: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      officeOnly(ctx.user);
      const c = procoreConfig();
      const d = await db();
      const [link] = await d
        .select({
          procoreCompanyName: procoreLinks.procoreCompanyName,
          procoreProjectId: procoreLinks.procoreProjectId,
          procoreProjectName: procoreLinks.procoreProjectName,
          linkedByUserId: procoreLinks.linkedByUserId,
          linkedByName: users.name,
          lastSyncAt: procoreLinks.lastSyncAt,
          lastSyncError: procoreLinks.lastSyncError,
        })
        .from(procoreLinks)
        .leftJoin(users, eq(users.id, procoreLinks.linkedByUserId))
        .where(eq(procoreLinks.projectId, input.projectId))
        .limit(1);
      const rows = await d
        .select()
        .from(procoreRecords)
        .where(eq(procoreRecords.projectId, input.projectId))
        .orderBy(asc(procoreRecords.kind), asc(procoreRecords.number));
      return {
        available: !!c,
        link: link
          ? { ...link, mine: link.linkedByUserId === ctx.user.id }
          : null,
        // Without a live link the records came from an imported log: when each kind was last imported.
        imported: link
          ? null
          : Object.fromEntries(
              (["rfi", "submittal"] as const).map(kind => [
                kind,
                rows.find(r => r.kind === kind)?.syncedAt ?? null,
              ])
            ),
        records: rows.map(r => ({
          id: r.id,
          kind: r.kind,
          number: r.number,
          title: r.title,
          status: r.status,
          dueDate: r.dueDate,
          ballInCourt: r.ballInCourt,
          revision: r.revision,
          discipline: r.discipline,
          updatedAt: r.externalUpdatedAt,
          url:
            // Imported rows carry no Procore id, so there is nothing to link to.
            c && link && PROCORE_KINDS.includes(r.kind as never)
              ? procoreRecordUrl(
                  c.appBase,
                  link.procoreProjectId,
                  r.kind as (typeof PROCORE_KINDS)[number],
                  r.externalId
                )
              : null,
        })),
      };
    }),

  /** Point a job at a Procore project the caller can see in Procore, then read it. */
  link: protectedProcedure
    .input(z.object({ projectId: zId, companyId: zId, procoreProjectId: zId }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      officeOnly(ctx.user);
      const c = config();
      let company: { id: number; name: string } | undefined,
        project: { id: number; name: string } | undefined;
      try {
        // Checked against Procore with the caller's own sign-in: the ids are not taken on trust.
        const token = await accessTokenFor(c, ctx.user.id);
        company = named(
          (await procoreList<Named>(c, token, "/rest/v1.0/companies")).rows
        ).find(x => x.id === input.companyId);
        project = named(
          (
            await procoreList<Named>(c, token, "/rest/v1.0/projects", {
              companyId: input.companyId,
              query: { company_id: String(input.companyId) },
            })
          ).rows
        ).find(x => x.id === input.procoreProjectId);
      } catch (error) {
        return explain(error);
      }
      if (!company || !project)
        bad("Your Procore account cannot see that project.");
      const d = await db();
      const values = {
        procoreCompanyId: company.id,
        procoreCompanyName: company.name,
        procoreProjectId: project.id,
        procoreProjectName: project.name,
        linkedByUserId: ctx.user.id,
        lastSyncAt: null,
        lastSyncError: null,
      };
      // A different Procore project means the old copies no longer belong to this job.
      await d
        .delete(procoreRecords)
        .where(eq(procoreRecords.projectId, input.projectId));
      await d
        .insert(procoreLinks)
        .values({ projectId: input.projectId, ...values })
        .onDuplicateKeyUpdate({ set: values });
      return syncProject(input.projectId);
    }),

  /**
   * Replace a job's RFI or submittal list with a log exported from Procore, for jobs where the general
   * contractor has not installed the live connection. The whole list for that kind is replaced, so the newest
   * export is always what shows.
   */
  importLog: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        kind: z.enum(["rfi", "submittal"]),
        records: z
          .array(
            z.object({
              number: importText(64),
              title: importText(500),
              status: importText(64),
              dueDate: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/)
                .nullable(),
              ballInCourt: importText(255),
              revision: importText(64),
              // The browser leaves private rows out before upload, so they never leave the PM's machine.
              // Here too, only a row marked not private is copied: missing or true, it is dropped.
              private: z.boolean().optional(),
            })
          )
          .min(1)
          .max(MAX_IMPORT_ROWS),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      officeOnly(ctx.user);
      const d = await db();
      const [linked] = await d
        .select({ id: procoreLinks.id })
        .from(procoreLinks)
        .where(eq(procoreLinks.projectId, input.projectId))
        .limit(1);
      if (linked)
        bad(
          "This job reads from Procore directly. Unlink it before importing a log."
        );
      const rows = input.records
        .filter(r => r.private === false)
        .map(({ private: _private, ...r }) => r);
      if (!rows.length)
        bad("No row is marked not private in Procore, so none are copied.");
      const syncedAt = new Date();
      await d.transaction(async tx => {
        await tx
          .delete(procoreRecords)
          .where(
            and(
              eq(procoreRecords.projectId, input.projectId),
              eq(procoreRecords.kind, input.kind)
            )
          );
        for (let i = 0; i < rows.length; i += 200)
          await tx.insert(procoreRecords).values(
            rows.slice(i, i + 200).map((r, n) => ({
              ...r,
              projectId: input.projectId,
              kind: input.kind,
              // Not a Procore id: the position in the file, which is all an export gives.
              externalId: `i${i + n + 1}`,
              discipline: null,
              externalUpdatedAt: null,
              syncedAt,
            }))
          );
      });
      return { imported: rows.length };
    }),

  /** Remove an imported log from a job. */
  clearImport: protectedProcedure
    .input(z.object({ projectId: zId, kind: z.enum(["rfi", "submittal"]) }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      officeOnly(ctx.user);
      const d = await db();
      const [linked] = await d
        .select({ id: procoreLinks.id })
        .from(procoreLinks)
        .where(eq(procoreLinks.projectId, input.projectId))
        .limit(1);
      if (linked) bad("This job reads from Procore directly.");
      await d
        .delete(procoreRecords)
        .where(
          and(
            eq(procoreRecords.projectId, input.projectId),
            eq(procoreRecords.kind, input.kind)
          )
        );
      return { ok: true };
    }),

  unlink: protectedProcedure
    .input(z.object({ projectId: zId }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      officeOnly(ctx.user);
      await forgetProjects([input.projectId]);
      return { ok: true };
    }),

  sync: protectedProcedure
    .input(z.object({ projectId: zId }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      officeOnly(ctx.user);
      try {
        return await syncProject(input.projectId);
      } catch (error) {
        // syncProject's own refusals are written for people; anything else is logged, not shown.
        if (error instanceof SyncRefused) return bad(error.message);
        console.error(
          "[procore] refresh failed:",
          (error as Error)?.name ?? "error"
        );
        return bad(
          "The Procore refresh did not finish. Try again in a few minutes."
        );
      }
    }),
});
