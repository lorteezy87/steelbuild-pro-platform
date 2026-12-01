import { TRPCError } from "@trpc/server";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { PRIORITIES, RESPONSIBLE_PARTIES } from "@shared/domain";
import { wfItems, wfStates } from "../../../drizzle/schema";
import { db } from "../../db";
import { hasPriv, requirePriv, sec } from "../../security/guard";
import { bad, zDayOpt, zId, zText } from "../_util";
export const enumOf = <T extends Record<string, string>>(o: T) =>
  z.enum(Object.keys(o) as [string, ...string[]]);
export type Ctx = Parameters<typeof sec>[0];

/** Can the user see items of this app on this project (or globally for global apps)? */
export async function assertItemAccess(
  ctx: Ctx,
  app: { scope: string },
  projectId: number | null,
  privilege: "log.view" | "log.create" | "log.edit" | "log.transition"
) {
  if (app.scope === "global") {
    await requirePriv(ctx, "bid.manage");
    return;
  }
  if (!projectId) bad("Choose a job");
  await requirePriv(ctx, privilege, projectId);
}

export async function loadItem(id: number) {
  const d = await db();
  const [item] = await d
    .select()
    .from(wfItems)
    .where(eq(wfItems.id, id))
    .limit(1);
  if (!item)
    throw new TRPCError({ code: "NOT_FOUND", message: "Log item not found" });
  return item;
}

export async function finFor(ctx: Ctx, projectId: number | null) {
  if (projectId) return hasPriv(ctx, "project.financials", projectId);
  return ctx.user.role === "admin" || (await hasPriv(ctx, "bid.manage"));
}

export const itemFields = {
  title: zText(255).min(1),
  description: z.string().max(20000).nullable(),
  priority: enumOf(PRIORITIES),
  assigneeId: zId.nullable(),
  responsibleParty: enumOf(RESPONSIBLE_PARTIES).nullable(),
  dueDate: zDayOpt,
  linkedTaskId: zId.nullable(),
  linkedDeliveryId: zId.nullable(),
};

/** Designer guard: every referenced state must belong to the app being edited. */
export async function assertStatesInApp(
  appId: number,
  stateIds: (number | null | undefined)[]
) {
  const ids = stateIds.filter((x): x is number => typeof x === "number");
  if (!ids.length) return;
  const d = await db();
  const rows = await d
    .select({ id: wfStates.id, appId: wfStates.appId })
    .from(wfStates)
    .where(inArray(wfStates.id, ids));
  if (rows.length !== new Set(ids).size || rows.some(r => r.appId !== appId))
    bad("State does not belong to this log type");
}
