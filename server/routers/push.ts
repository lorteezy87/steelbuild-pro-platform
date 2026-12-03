import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { pushSubscriptions } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import {
  allowedPushEndpoint,
  endpointHash,
  pushPublicKey,
  sendPush,
} from "../services/push";
import { bad } from "./_util";

const MAX_DEVICES = 10;
const key = z.string().regex(/^[A-Za-z0-9_-]{16,255}=*$/);

/** Push notifications on this device (see services/push.ts). */
export const pushRouter = router({
  /** Whether push is available, the key the browser subscribes with, and how many devices this person has. */
  status: protectedProcedure.query(async ({ ctx }) => {
    const publicKey = await pushPublicKey();
    if (!publicKey) return { available: false, publicKey: null, devices: 0 };
    const d = await db();
    const mine = await d
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, ctx.user.id));
    return { available: true, publicKey, devices: mine.length };
  }),

  subscribe: protectedProcedure
    .input(
      z.object({
        endpoint: z.string().url().max(1000),
        keys: z.object({ p256dh: key, auth: key.max(64) }),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!(await pushPublicKey()))
        bad("Push notifications are not available.");
      if (!allowedPushEndpoint(input.endpoint))
        bad("This browser's push service is not supported.");
      const d = await db();
      const hash = endpointHash(input.endpoint);
      const mine = await d
        .select({
          id: pushSubscriptions.id,
          hash: pushSubscriptions.endpointHash,
        })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, ctx.user.id));
      if (mine.length >= MAX_DEVICES && !mine.some(m => m.hash === hash))
        bad(
          `Notifications are already on for ${MAX_DEVICES} devices. Turn one off first.`
        );
      // A device belongs to whoever signed in on it last: a shared tablet must not buzz for the previous person.
      await d
        .insert(pushSubscriptions)
        .values({
          userId: ctx.user.id,
          endpoint: input.endpoint,
          endpointHash: hash,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
        })
        .onDuplicateKeyUpdate({
          set: {
            userId: ctx.user.id,
            endpoint: input.endpoint,
            p256dh: input.keys.p256dh,
            auth: input.keys.auth,
          },
        });
      return { ok: true };
    }),

  unsubscribe: protectedProcedure
    .input(z.object({ endpoint: z.string().max(1000) }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      await d
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.userId, ctx.user.id),
            eq(pushSubscriptions.endpointHash, endpointHash(input.endpoint))
          )
        );
      return { ok: true };
    }),

  /** Sends a test notification to this person's own devices. */
  test: protectedProcedure.mutation(async ({ ctx }) => {
    const sent = await sendPush([ctx.user.id], {
      title: "SteelBuild Pro",
      body: "Notifications are on for this device.",
      link: "/my-work",
    });
    return { sent };
  }),
});
