import { describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ db: vi.fn() }));
vi.mock("../db", () => ({ db: h.db }));
vi.mock("../bootstrap", () => ({ getSetting: vi.fn() }));
vi.mock("../tenancy", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const context = new AsyncLocalStorage<any>();
  return {
    sharedHosting: () => true,
    requireTenant: () => {
      const t = context.getStore();
      if (!t) throw new Error("Missing tenant");
      return t;
    },
    runWithTenant: (t: any, fn: any) => context.run(t, fn),
  };
});
import { runWithTenant, requireTenant } from "../tenancy";
import { calendars } from "../../drizzle/schema";
import { getCalendar, invalidateCalendars } from "./calendars";
const tenant = (id: string) => ({ id }) as any;

describe("tenant calendar cache isolation", () => {
  it("separates overlapping calendar IDs and default IDs, including invalidation", async () => {
    h.db.mockImplementation(async () => {
      const id = requireTenant().id;
      return {
        select: () => ({
          from: (table: unknown) => {
            const rows =
              table === calendars
                ? [
                    {
                      id: 1,
                      isDefault: true,
                      workDays: [1],
                      hoursPerDay: id === "alpha" ? 8 : 10,
                    },
                  ]
                : [];
            const chain: any = {
              where: () => chain,
              limit: () => Promise.resolve(rows),
              then: (resolve: any) => Promise.resolve(rows).then(resolve),
            };
            return chain;
          },
        }),
      };
    });
    const a = await runWithTenant(tenant("alpha"), () => getCalendar(null));
    const b = await runWithTenant(tenant("beta"), () => getCalendar(null));
    expect(a).not.toBe(b);
    expect(a.hoursPerDay).toBe(8);
    expect(b.hoursPerDay).toBe(10);
    await runWithTenant(tenant("alpha"), async () => {
      invalidateCalendars();
      expect(await getCalendar(1)).not.toBe(a);
    });
    expect(await runWithTenant(tenant("beta"), () => getCalendar(1))).toEqual(
      b
    );
    await expect(getCalendar(1)).rejects.toThrow("Missing tenant");
  }, 30_000);
});
import { loadSecurity, invalidateRoleCache } from "../security/guard";
import {
  securityRoles,
  rolePrivileges,
  roleAssignments,
} from "../../drizzle/schema";
it("does not reuse a different company's role privileges for identical user and role IDs", async () => {
  h.db.mockImplementation(async () => {
    const id = requireTenant().id;
    return {
      select: () => ({
        from: (table: unknown) => {
          const rows =
            table === securityRoles
              ? [{ id: 1, key: "member" }]
              : table === rolePrivileges
                ? [
                    {
                      roleId: 1,
                      privilege: "project.financials",
                      effect: id === "alpha" ? "grant" : "deny",
                    },
                  ]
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
    };
  });
  const user = { id: 1, role: "user", accessType: "full" } as any;
  const a = await runWithTenant(tenant("alpha"), () => loadSecurity(user));
  const b = await runWithTenant(tenant("beta"), () => loadSecurity(user));
  expect(a.roles.get(1)?.privileges.get("project.financials")).toBe("grant");
  expect(b.roles.get(1)?.privileges.get("project.financials")).toBe("deny");
  runWithTenant(tenant("alpha"), invalidateRoleCache);
  expect(
    (await runWithTenant(tenant("beta"), () => loadSecurity(user))).roles
  ).toEqual(b.roles);
});
