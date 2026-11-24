import { describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ connect: vi.fn(), names: [] as string[] }));
vi.mock("mysql2/promise", () => ({ default: { createConnection: h.connect } }));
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
import { withDatabaseLock } from "./databaseLock";
describe("tenant advisory lock connections", () => {
  it("never falls back to the default DB and uses distinct database-scoped locks", async () => {
    h.connect.mockImplementation(async ({ uri: url }: { uri: string }) => ({
      on: vi.fn(),
      destroy: vi.fn(),
      query: async ({ sql }: { sql: string }, values: string[]) => {
        if (sql.includes("DATABASE()"))
          return [[{ dbName: new URL(url).pathname }]];
        if (sql.includes("GET_LOCK")) {
          h.names.push(values[0]);
          return [[{ acquired: 1 }]];
        }
        return [[]];
      },
    }));
    await expect(
      withDatabaseLock("scheduled-sweeps", async () => {})
    ).rejects.toThrow("Missing tenant");
    expect(h.connect).not.toHaveBeenCalled();
    const seen: string[] = [];
    await Promise.all(
      ["alpha", "beta"].map(id =>
        runWithTenant({ id, databaseUrl: `mysql://host/${id}` } as any, () =>
          withDatabaseLock("scheduled-sweeps", async () => {
            await Promise.resolve();
            seen.push(requireTenant().id);
          })
        )
      )
    );
    expect(h.connect.mock.calls.map(call => call[0].uri).sort()).toEqual([
      "mysql://host/alpha",
      "mysql://host/beta",
    ]);
    expect(new Set(h.names).size).toBe(2);
    expect(seen.sort()).toEqual(["alpha", "beta"]);
  });
});
