import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  shared: false,
  rows: [] as any[],
  reads: 0,
  missing: false,
}));
vi.mock("../tenancy", () => ({
  sharedHosting: () => h.shared,
  requireTenant: () => ({ id: "fixture" }),
}));
vi.mock("../bootstrap", () => ({ getSetting: vi.fn() }));
vi.mock("../db", () => ({
  db: async () => ({
    select: () => ({
      from: (table: any) => {
        const rows = table === calendars ? h.rows : [];
        const chain: any = {
          where: () => {
            h.reads++;
            return chain;
          },
          limit: async () => (h.missing ? [] : rows),
          then: (resolve: any) => Promise.resolve(rows).then(resolve),
        };
        return chain;
      },
    }),
  }),
}));
import { calendars } from "../../drizzle/schema";
import { getCalendar, invalidateCalendars } from "./calendars";
beforeEach(() => {
  h.shared = false;
  invalidateCalendars();
  h.shared = true;
  invalidateCalendars();
  h.shared = false;
  h.reads = 0;
  h.missing = false;
  h.rows = [{ id: 1, isDefault: true, workDays: [1], hoursPerDay: 8 }];
});
afterEach(() => vi.useRealTimers());
it("bounds fallback when a default disappears between listing and loading", async () => {
  h.missing = true;
  const result = await getCalendar(null);
  expect(result.hoursPerDay).toBe(8);
  expect(h.reads).toBe(2);
});
it("bounds retained calendar objects and expires old entries", async () => {
  const first = await getCalendar(1);
  for (let id = 2; id <= 202; id++) await getCalendar(id);
  expect(await getCalendar(1)).not.toBe(first);
  vi.useFakeTimers();
  const cached = await getCalendar(1);
  vi.advanceTimersByTime(60001);
  expect(await getCalendar(1)).not.toBe(cached);
  // Builds 200 calendars; slow hosted Windows runners need more than the default 5 seconds.
}, 30_000);
it("observes another replica calendar edit immediately in shared mode", async () => {
  h.shared = true;
  expect((await getCalendar(null)).hoursPerDay).toBe(8);
  h.rows = [{ id: 1, isDefault: true, workDays: [1], hoursPerDay: 10 }];
  expect((await getCalendar(null)).hoursPerDay).toBe(10);
  h.rows = [];
  expect((await getCalendar(null)).hoursPerDay).toBe(8);
});
