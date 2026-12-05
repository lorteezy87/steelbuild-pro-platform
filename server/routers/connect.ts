import { z } from "zod";
import { calendarEvents, calendarSubscriptions } from "../../drizzle/schema";
import { and, eq } from "drizzle-orm";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { parseState } from "../services/procore/callback";
import {
  beginSignIn,
  ConnectError,
  exchangeCode,
  readConnection,
  removeConnection,
  saveConnection,
  takeSignIn,
} from "../services/connect/oauth";
import {
  PROVIDER_KEYS,
  providerConfig,
  providerLabel,
  type ProviderKey,
} from "../services/connect/providers";
import { graphGet } from "../services/microsoft/graph";
import {
  isCalendarProvider,
  removeJobCalendar,
} from "../services/calendar/sync";
import { googleAccount, googleRevoke } from "../services/google/api";
import { currentTenant, sharedHosting } from "../tenancy";
import { bad } from "./_util";

const zProvider = z.enum(PROVIDER_KEYS as [ProviderKey, ...ProviderKey[]]);

/** A service's own message is safe to show; anything else is not passed on. */
export const explainConnect = (error: unknown, label: string): never =>
  bad(
    error instanceof ConnectError
      ? error.message
      : `${label} could not be reached. Try again in a few minutes.`
  );

export function requireProvider(key: ProviderKey) {
  const config = providerConfig(key);
  if (!config) bad(`${providerLabel(key)} is not set up on this server yet.`);
  return config;
}

/** Who is signed in at the service, for the Settings screen. Best effort. */
async function accountName(key: ProviderKey, accessToken: string) {
  if (key === "microsoft") {
    const me = await graphGet<{ mail?: string; userPrincipalName?: string }>(
      accessToken,
      "/me",
      { $select: "mail,userPrincipalName" }
    ).catch(() => null);
    const name = me?.mail || me?.userPrincipalName;
    return typeof name === "string" ? name.slice(0, 320) : null;
  }
  if (key === "google") return googleAccount(accessToken).catch(() => null);
  return null;
}

/**
 * Each person connects their own account at an outside service and the app acts with that account's
 * access, no more. Connections are per person: one person's sign-in is never used for another.
 */
export const connectRouter = router({
  /** The services this server offers, and whether this person has connected each. */
  status: protectedProcedure.query(async ({ ctx }) =>
    Promise.all(
      PROVIDER_KEYS.map(async key => {
        const config = providerConfig(key);
        const mine = config ? await readConnection(key, ctx.user.id) : null;
        return {
          key,
          label: providerLabel(key),
          available: !!config,
          connected: !!mine,
          account: mine?.row.account ?? null,
        };
      })
    )
  ),

  /** Start connecting: returns the service's sign-in address for the browser to open. */
  begin: protectedProcedure
    .input(z.object({ provider: zProvider }))
    .mutation(async ({ ctx, input }) => {
      const config = requireProvider(input.provider);
      const company = sharedHosting() ? (currentTenant()?.id ?? null) : null;
      return { url: await beginSignIn(config, ctx.user.id, company) };
    }),

  /** Finish connecting with the code the service sent back. The state must be one this same person started. */
  finish: protectedProcedure
    .input(
      z.object({
        provider: zProvider,
        code: z.string().min(8).max(4096),
        state: z.string().max(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const config = requireProvider(input.provider);
      const state = parseState(input.state);
      if (!state)
        bad(`This ${config.label} sign-in link is not valid. Start again.`);
      const verifier = await takeSignIn(
        input.provider,
        ctx.user.id,
        state.nonce
      );
      if (!verifier)
        bad(`This ${config.label} sign-in has expired. Start again.`);
      try {
        const tokens = await exchangeCode(config, input.code, verifier);
        const account = await accountName(input.provider, tokens.accessToken);
        await saveConnection(input.provider, ctx.user.id, tokens, account);
        return { account, label: config.label };
      } catch (error) {
        return explainConnect(error, config.label);
      }
    }),

  /**
   * Disconnect: the stored sign-in is destroyed and this app's calendar entries are taken down first,
   * while it can still reach them. Documents already filed on jobs stay: they are the job's records now.
   */
  disconnect: protectedProcedure
    .input(z.object({ provider: zProvider }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const subscribed = await d
        .select({ projectId: calendarSubscriptions.projectId })
        .from(calendarSubscriptions)
        .where(
          and(
            eq(calendarSubscriptions.userId, ctx.user.id),
            eq(calendarSubscriptions.provider, input.provider)
          )
        );
      if (isCalendarProvider(input.provider))
        for (const { projectId } of subscribed)
          await removeJobCalendar(input.provider, ctx.user.id, projectId).catch(
            () => undefined
          );
      await d
        .delete(calendarEvents)
        .where(
          and(
            eq(calendarEvents.userId, ctx.user.id),
            eq(calendarEvents.provider, input.provider)
          )
        );
      // Where the service offers it, end the sign-in there too, so it is not left standing.
      if (input.provider === "google") {
        const found = await readConnection("google", ctx.user.id);
        if (found) await googleRevoke(found.tokens.refreshToken);
      }
      await removeConnection(input.provider, ctx.user.id);
      return { calendarsRemoved: subscribed.length };
    }),
});
