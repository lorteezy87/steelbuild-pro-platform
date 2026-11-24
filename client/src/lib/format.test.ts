import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFS, resolvePrefs, type Prefs } from "@shared/prefs";
const state = vi.hoisted(() => ({ prefs: undefined as unknown as Prefs }));
vi.mock("./prefs", () => ({ getPrefs: () => state.prefs }));
import {
  addDays,
  displayWeekStart,
  fmtAgo,
  fmtDate,
  fmtDateShort,
  fmtDateTime,
  fmtHours,
  fmtLength,
  fmtMoney,
  fmtNum,
  fmtPct,
  fmtTons,
  weekStart,
} from "./format";
beforeEach(() => {
  state.prefs = resolvePrefs({}, {});
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-07T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});
describe("preference-aware display formatting", () => {
  it("preserves the existing default strings exactly", () => {
    expect(state.prefs).toEqual(DEFAULT_PREFS);
    expect(fmtDate("2026-11-05")).toBe("Nov 5");
    expect(fmtDate("2025-11-05")).toBe("Nov 5, 2025");
    expect(fmtDate("2026-11-05", { year: true })).toBe("Nov 5, 2026");
    expect(fmtDateShort("2026-11-05")).toBe("11/05/26");
    const timestamp = new Date("2026-11-05T17:00:00Z");
    expect(fmtDateTime(timestamp)).toBe(
      timestamp.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    );
    expect(fmtTons(1)).toBe("1 t");
    expect(fmtTons(12.5)).toBe("12.5 t");
    expect(fmtTons(1200)).toBe("1,200 t");
    expect(fmtMoney(1250000)).toBe("$1,250,000");
    expect(fmtMoney(12.5, { cents: true })).toBe("$12.50");
    expect(fmtMoney(1250000, { compact: true })).toBe("$1.25M");
    expect(fmtNum(1250)).toBe("1,250");
    expect(fmtHours(1.25)).toBe("1.25 h");
    expect(fmtPct(12.5, 1)).toBe("12.5%");
    expect(fmtAgo(new Date())).toBe("just now");
  });
  it.each([
    ["mdy", "11/05/2026"],
    ["iso", "2026-11-05"],
    ["dmy", "05 Nov 2026"],
  ] as const)(
    "applies %s dates without shifting plain dates",
    (dateFormat, result) => {
      state.prefs = resolvePrefs(
        {},
        { formats: { dateFormat, timeZone: "Pacific/Kiritimati" } }
      );
      expect(fmtDate("2026-11-05")).toBe(result);
      expect(fmtDateShort("2026-11-05")).toBe(result);
    }
  );
  it("applies time zone to timestamps only", () => {
    state.prefs = resolvePrefs(
      {},
      { formats: { dateFormat: "iso", timeZone: "America/Phoenix" } }
    );
    expect(fmtDateTime("2026-11-05T01:00:00Z")).toContain("2026-11-04");
    expect(fmtDate("2026-11-05")).toBe("2026-11-05");
    state.prefs = resolvePrefs(
      {},
      { formats: { timeZone: "America/Phoenix" } }
    );
    const d = new Date("2026-11-05T01:00:00Z");
    expect(fmtDateTime(d)).toBe(
      d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Phoenix",
      })
    );
  });
  it("formats weight units from stored US tons", () => {
    state.prefs = resolvePrefs({}, { formats: { weight: "lbs" } });
    expect(fmtTons(1)).toBe("2,000 lb");
    state.prefs = resolvePrefs({}, { formats: { weight: "tonnes" } });
    expect(fmtTons(1)).toBe("0.9 metric t");
  });
  it("formats displayed lengths and thousands", () => {
    expect(fmtLength(12.5)).toBe("12'-6\"");
    state.prefs = resolvePrefs({}, { formats: { length: "ft", money: "k" } });
    expect(fmtLength(12.5)).toBe("12.5'");
    expect(fmtMoney(1250000)).toBe("$1,250K");
    expect(fmtMoney(-1250000)).toBe("-$1,250K");
    state.prefs = resolvePrefs({}, { formats: { length: "mm" } });
    expect(fmtLength(1)).toBe("305 mm");
  });
  it("keeps storage weeks Monday regardless of display week start", () => {
    state.prefs = resolvePrefs({}, { formats: { weekStart: "sun" } });
    expect(weekStart("2026-11-05")).toBe("2026-11-02");
    expect(displayWeekStart("2026-11-05")).toBe("2026-11-01");
    expect(addDays("2026-11-05", 1)).toBe("2026-11-06");
    state.prefs = resolvePrefs({}, { formats: { weekStart: "mon" } });
    expect(displayWeekStart("2026-11-05")).toBe("2026-11-02");
  });
  it("handles missing and invalid values", () => {
    for (const fn of [fmtMoney, fmtTons, fmtNum, fmtHours, fmtLength]) {
      expect(fn(null)).toBe("—");
      expect(fn(NaN)).toBe("—");
    }
    expect(fmtDateTime("invalid")).toBe("—");
    expect(fmtDate(null)).toBe("—");
  });
});
