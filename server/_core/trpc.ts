import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { ensureBootstrap } from "../bootstrap";
import {
  assertAllowed,
  currentAccount,
  seatHoldError,
} from "../billing/entitlements";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;
export const createCallerFactory = t.createCallerFactory;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  await ensureBootstrap();
  if (!ctx.user.isActive || ctx.user.accessType === "passive") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Your account is not enabled for sign-in. Contact your administrator.",
    });
  }

  // Plan and subscription limits, decided here so no screen can bypass them.
  const account = currentAccount();
  assertAllowed(account, { path: opts.path, type: opts.type });
  // More seat holders than the plan pays for (after a downgrade): the newest non-admins wait.
  // Sign-out and billing still answer so the person can leave or an admin can fix it.
  if (!/^(auth|billing)\./.test(opts.path)) {
    const overSeats = await seatHoldError(ctx.user, account);
    if (overSeats)
      throw new TRPCError({ code: "FORBIDDEN", message: overSeats });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

export const adminProcedure = protectedProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  })
);
