import { TRPCError } from "@trpc/server";
import { and, desc, eq, or, count } from "drizzle-orm";
import { z } from "zod";
import { VIEW_LISTS } from "@shared/prefs";
import { normalizeView, viewConfigSchema } from "@shared/views";
import { savedViews, users } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { zId, zText } from "./_util";

const listKey = z.enum(VIEW_LISTS);
const saveInput = z
  .object({
    id: zId.optional(),
    listKey,
    name: zText(120).min(1),
    config: z.unknown(),
    isShared: z.boolean().default(false),
  })
  .strict()
  .superRefine((input, ctx) => {
    const result = viewConfigSchema(input.listKey).safeParse(input.config);
    if (!result.success)
      for (const issue of result.error.issues)
        ctx.addIssue({
          code: "custom",
          path: ["config", ...issue.path],
          message: issue.message,
        });
  });
const forbidden = () =>
  new TRPCError({
    code: "FORBIDDEN",
    message: "Only the owner or an administrator may change this view.",
  });
export const viewsRouter = router({
  list: protectedProcedure
    .input(z.object({ listKey }))
    .query(async ({ ctx, input }) => {
      const d = await db();
      const rows = await d
        .select({ view: savedViews, ownerName: users.name })
        .from(savedViews)
        .leftJoin(users, eq(users.id, savedViews.ownerId))
        .where(
          and(
            eq(savedViews.listKey, input.listKey),
            or(
              eq(savedViews.ownerId, ctx.user.id),
              eq(savedViews.isShared, true)
            )
          )
        )
        .orderBy(desc(savedViews.updatedAt));
      return rows.map(({ view, ownerName }) => ({
        ...view,
        listKey: input.listKey,
        config: normalizeView(input.listKey, view.config),
        ownerName: ownerName ?? "Former user",
        mine: view.ownerId === ctx.user.id,
        canEdit: view.ownerId === ctx.user.id || ctx.user.role === "admin",
        readOnly: view.ownerId !== ctx.user.id && ctx.user.role !== "admin",
      }));
    }),
  save: protectedProcedure.input(saveInput).mutation(async ({ ctx, input }) => {
    const config = viewConfigSchema(input.listKey).parse(input.config);
    const d = await db();
    return d.transaction(async tx => {
      if (input.id) {
        const [current] = await tx
          .select()
          .from(savedViews)
          .where(eq(savedViews.id, input.id))
          .limit(1)
          .for("update");
        if (!current)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "View not found.",
          });
        if (current.ownerId !== ctx.user.id && ctx.user.role !== "admin")
          throw forbidden();
        if (current.listKey !== input.listKey)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "A view cannot move to another list.",
          });
        // The owner predicate is retained on the write, not just checked in an earlier SELECT.
        await tx
          .update(savedViews)
          .set({ name: input.name, config, isShared: input.isShared })
          .where(
            and(
              eq(savedViews.id, current.id),
              eq(savedViews.ownerId, current.ownerId)
            )
          );
        return { id: current.id };
      }
      // Serialize creates per owner across tabs/server instances. Locking a stable existing row
      // avoids the empty-range race in a count-then-insert of saved_views.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, ctx.user.id))
        .limit(1)
        .for("update");
      const [n] = await tx
        .select({ total: count() })
        .from(savedViews)
        .where(
          and(
            eq(savedViews.ownerId, ctx.user.id),
            eq(savedViews.listKey, input.listKey)
          )
        );
      if (n.total >= 50)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Maximum 50 saved views per list. Delete a view before adding another.",
        });
      const [{ id }] = await tx
        .insert(savedViews)
        .values({
          ownerId: ctx.user.id,
          listKey: input.listKey,
          name: input.name,
          config,
          isShared: input.isShared,
        })
        .$returningId();
      return { id };
    });
  }),
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      return d.transaction(async tx => {
        const [current] = await tx
          .select()
          .from(savedViews)
          .where(eq(savedViews.id, input.id))
          .limit(1)
          .for("update");
        if (!current)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "View not found.",
          });
        if (current.ownerId !== ctx.user.id && ctx.user.role !== "admin")
          throw forbidden();
        await tx
          .delete(savedViews)
          .where(
            and(
              eq(savedViews.id, current.id),
              eq(savedViews.ownerId, current.ownerId)
            )
          );
        return { ok: true };
      });
    }),
});
