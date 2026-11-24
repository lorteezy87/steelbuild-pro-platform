import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREFS,
  inQuietHours,
  mergeOverrides,
  prefsPatchSchema,
  resetOverrides,
  resolvePrefs,
  sanitizeOverrides,
  wantsNotification,
} from "./prefs";

describe("prefs", () => {
  it("resolves defaults ← company ← user leaf by leaf", () => {
    const p = resolvePrefs(
      { formats: { weight: "lbs", money: "k" } },
      { formats: { weight: "tonnes" } }
    );
    expect(p.formats.weight).toBe("tonnes");
    expect(p.formats.money).toBe("k");
    expect(p.formats.dateFormat).toBe(DEFAULT_PREFS.formats.dateFormat);
    expect(p.appearance).toEqual(DEFAULT_PREFS.appearance);
  });

  it("ignores invalid or unknown stored values instead of throwing", () => {
    const p = resolvePrefs(
      { appearance: { textSize: "huge" }, bogus: 1 },
      { home: { startPage: "https://evil.example" }, formats: "x" }
    );
    expect(p.appearance.textSize).toBe("m");
    expect(p.home.startPage).toBe("/");
    expect(sanitizeOverrides(null)).toEqual({});
    expect(
      sanitizeOverrides({
        notifications: { events: { mention: false, nope: true } },
      })
    ).toEqual({ notifications: { events: { mention: false } } });
  });

  it("merges record sections key by key and removes defaultViews with null", () => {
    let o = mergeOverrides(
      {},
      {
        notifications: { events: { mention: false } },
        defaultViews: { jobs: 4, tasks: 9 },
      }
    );
    o = mergeOverrides(o, {
      notifications: { events: { approval: false } },
      defaultViews: { jobs: null },
    });
    expect(o).toEqual({
      notifications: { events: { mention: false, approval: false } },
      defaultViews: { tasks: 9 },
    });
  });

  it("resets one section or everything", () => {
    const o = mergeOverrides(
      {},
      { formats: { weight: "lbs" }, appearance: { density: "compact" } }
    );
    expect(resetOverrides(o, "formats")).toEqual({
      appearance: { density: "compact" },
    });
    expect(resetOverrides(o)).toEqual({});
  });

  it("rejects unknown keys and external start pages in patches", () => {
    expect(
      prefsPatchSchema.safeParse({ appearance: { colour: "red" } }).success
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ home: { startPage: "//evil.example" } })
        .success
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ home: { startPage: "/dashboards/12" } })
        .success
    ).toBe(true);
  });

  it("filters notifications and handles overnight quiet hours", () => {
    const p = resolvePrefs(
      {},
      {
        notifications: {
          events: { report: false },
          quietHours: { enabled: true, start: "20:00", end: "06:00" },
        },
      }
    );
    expect(wantsNotification(p, "report")).toBe(false);
    expect(wantsNotification(p, "mention")).toBe(true);
    expect(inQuietHours(p, "23:15")).toBe(true);
    expect(inQuietHours(p, "05:59")).toBe(true);
    expect(inQuietHours(p, "06:00")).toBe(false);
    expect(inQuietHours(p, "12:00")).toBe(false);
  });
});
