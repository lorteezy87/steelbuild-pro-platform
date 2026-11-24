import { describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  seen: [] as string[],
  locks: [] as string[],
  blockAlpha: undefined as undefined | Promise<void>,
  betaDone: undefined as undefined | (() => void),
}));
vi.mock("../tenancy", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const context = new AsyncLocalStorage<any>();
  return {
    sharedHosting: () => true,
    configuredTenants: () => [{ id: "alpha" }, { id: "beta" }],
    requireTenant: () => {
      const t = context.getStore();
      if (!t) throw new Error("Missing tenant");
      return t;
    },
    runWithTenant: (t: any, fn: any) => context.run(t, fn),
  };
});
vi.mock("../services/databaseLock", () => ({
  withDatabaseLock: async (_: string, fn: any) => {
    h.locks.push(requireTenant().id);
    return fn(new AbortController().signal);
  },
}));
vi.mock("../bootstrap", () => ({
  ensureBootstrap: async () => {},
  getSetting: async () => "today",
  setSetting: async () => {},
}));
vi.mock("../services/calendars", () => ({ orgToday: async () => "today" }));
vi.mock("../services/recompute", () => ({ recomputeAll: vi.fn() }));
vi.mock("../services/dailyPostingRecovery", () => ({
  drainDailyPostingRecomputes: async () => {},
}));
vi.mock("../services/wf", () => ({ sweepSla: async () => {} }));
vi.mock("../webhooks/dispatcher", () => ({
  retryDueDeliveries: async () => {},
}));
vi.mock("../services/reportSchedules", () => ({
  runReportSchedules: async () => {
    if (requireTenant().id === "alpha" && h.blockAlpha) await h.blockAlpha;
    await new Promise(resolve => setTimeout(resolve, 1));
    h.seen.push(`${requireTenant().id}:report:1`);
    if (requireTenant().id === "beta") h.betaDone?.();
  },
}));
vi.mock("../services/digest", () => ({
  runNotificationDigests: async () => {
    h.seen.push(`${requireTenant().id}:recipient:1`);
  },
}));
import { requireTenant, runWithTenant } from "../tenancy";
import { tick } from "./index";
describe("shared hosting jobs", () => {
  it("continues another company's recovery while one worker is blocked", async () => {
    h.seen = [];
    h.locks = [];
    let release!: () => void;
    h.blockAlpha = new Promise<void>(resolve => (release = resolve));
    const beta = new Promise<void>(resolve => (h.betaDone = resolve));
    const running = tick();
    try {
      await beta;
      expect(h.seen).toContain("beta:report:1");
      expect(h.seen).not.toContain("alpha:report:1");
    } finally {
      release();
      await running;
      h.blockAlpha = undefined;
      h.betaDone = undefined;
      h.seen = [];
      h.locks = [];
    }
  });
  it("runs overlapping report and recipient IDs in each registered tenant, even when invoked inside a request", async () => {
    await runWithTenant({ id: "unrelated-request" } as any, tick);
    expect(h.locks).toEqual(["alpha", "beta"]);
    expect(h.seen).toEqual([
      "alpha:report:1",
      "alpha:recipient:1",
      "beta:report:1",
      "beta:recipient:1",
    ]);
  });
});
