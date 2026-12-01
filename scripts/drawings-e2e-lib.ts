/**
 * End-to-end check of the drawing register through the real tRPC router and database.
 * Run against a throwaway database: DATABASE_URL=... npx tsx scripts/drawings-e2e.ts
 * File storage is stubbed (no network): uploads return a fake /manus-storage/ path.
 */
import { and, eq } from "drizzle-orm";
import {
  roleAssignments,
  securityRoles,
  users,
  type User,
} from "../drizzle/schema";
import { db } from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

export let pass = 0;

export let fail = 0;

export const ok = (name: string, cond: boolean, info?: unknown) => {
  if (cond) pass++;
  else fail++;
  console.log(
    `${cond ? "PASS" : "FAIL"} ${name}${!cond && info !== undefined ? " — " + JSON.stringify(info).slice(0, 400) : ""}`
  );
};

export async function expectErr(
  name: string,
  fn: () => Promise<unknown>,
  re: RegExp
) {
  try {
    await fn();
    ok(name, false, "no error");
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    ok(name, re.test(m), m);
  }
}

export async function userWith(
  openId: string,
  name: string,
  accessType: string,
  roleKey: string | null,
  projectId: number
) {
  const d = await db();
  let [u] = await d
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  if (!u) {
    await d.insert(users).values({
      openId,
      name,
      email: `${openId.slice(6)}@example.com`,
      role: "user",
      accessType,
      loginMethod: "test",
    });
    [u] = await d.select().from(users).where(eq(users.openId, openId)).limit(1);
  }
  if (roleKey) {
    const [r] = await d
      .select()
      .from(securityRoles)
      .where(eq(securityRoles.key, roleKey))
      .limit(1);
    const has = await d
      .select()
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.userId, u.id),
          eq(roleAssignments.scopeId, projectId)
        )
      );
    if (!has.length)
      await d.insert(roleAssignments).values({
        userId: u.id,
        roleId: r.id,
        scopeType: "project",
        scopeId: projectId,
      });
  }
  return u;
}

export const caller = (u: User) =>
  appRouter.createCaller({
    req: { headers: {} } as TrpcContext["req"],
    res: { cookie() {}, clearCookie() {} } as unknown as TrpcContext["res"],
    user: u,
    quiet: true,
  } as TrpcContext);

export const pdf = (name: string) => ({
  fileName: name,
  mimeType: "application/pdf",
  base64: Buffer.from("%PDF-1.4 test " + name).toString("base64"),
});
