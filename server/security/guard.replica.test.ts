import { expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ effect: "grant", shared: true }));
vi.mock("../tenancy", () => ({
  sharedHosting: () => h.shared,
  requireTenant: () => ({ id: "replica" }),
}));
vi.mock("../db", () => ({
  db: async () => ({
    select: () => ({
      from: (table: unknown) => {
        const rows =
          table === securityRoles
            ? [{ id: 1, key: "member" }]
            : table === rolePrivileges
              ? [{ roleId: 1, privilege: "project.view", effect: h.effect }]
              : table === roleAssignments
                ? [{ roleId: 1, scopeType: "global", scopeId: null }]
                : [];
        const chain: any = {
          where: () => chain,
          innerJoin: () => chain,
          limit: () => Promise.resolve(rows),
          then: (resolve: any) => Promise.resolve(rows).then(resolve),
        };
        return chain;
      },
    }),
  }),
}));
import {
  securityRoles,
  rolePrivileges,
  roleAssignments,
} from "../../drizzle/schema";
import { hasPriv, invalidateRoleCache, sec } from "./guard";
const user = { id: 1, role: "user", accessType: "full" } as any;
it("observes another replica's committed role change on the next request while memoizing this request", async () => {
  h.shared = true;
  h.effect = "grant";
  const first = { user, req: {} };
  expect(await hasPriv(first, "project.view")).toBe(true);
  expect(sec(first)).toBe(sec(first));
  h.effect = "deny"; // No process-local invalidateRoleCache call from the other replica.
  expect(await hasPriv({ user, req: {} }, "project.view")).toBe(false);
});
it("preserves the legacy role cache until explicit invalidation", async () => {
  h.shared = false;
  h.effect = "grant";
  invalidateRoleCache();
  expect(await hasPriv({ user, req: {} }, "project.view")).toBe(true);
  h.effect = "deny";
  expect(await hasPriv({ user, req: {} }, "project.view")).toBe(true);
  invalidateRoleCache();
  expect(await hasPriv({ user, req: {} }, "project.view")).toBe(false);
});
