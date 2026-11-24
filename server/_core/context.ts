import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { TRPCError } from "@trpc/server";
import { HttpError } from "@shared/_core/errors";
import { SERVICE_UNAVAILABLE_MSG } from "@shared/const";
import type { User } from "../../drizzle/schema";
import type { SecurityData } from "../security/access";
import { sdk } from "./sdk";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** Lazily-loaded permission data (see server/security/guard.ts). */
  sec?: Promise<SecurityData>;
  /** When true, mutations skip notifications and webhooks (REST ?notifications=false). */
  quiet?: boolean;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;
  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // "Not signed in" (HttpError) is normal: authentication is optional for public procedures.
    // Anything else means the session could not be checked at all, usually the database not answering.
    // That must not be reported as "please sign in": the browser would throw the user out to the sign-in
    // page and lose what they were typing, over an outage that clears in seconds.
    if (!(error instanceof HttpError)) {
      console.warn(
        JSON.stringify({
          event: "auth_unavailable",
          error: String((error as Error)?.message ?? error).slice(0, 300),
        })
      );
      throw new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: SERVICE_UNAVAILABLE_MSG,
      });
    }
    user = null;
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
