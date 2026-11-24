import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIFT_OVERLAYS,
  DEFAULT_PREFS,
  liftOverlaysSchema,
  mergeOverrides,
  prefsPatchSchema,
  prefsSchema,
  resetOverrides,
  resolvePrefs,
  sanitizeOverrides,
} from "@shared/prefs";
import { LIFT_OVERLAY_OPTIONS } from "./overlays";

describe("lift overlay preferences", () => {
  it("has complete boolean defaults and a menu entry for every overlay", () => {
    expect(prefsSchema.safeParse(DEFAULT_PREFS).success).toBe(true);
    expect(liftOverlaysSchema.parse(DEFAULT_LIFT_OVERLAYS)).toEqual(
      DEFAULT_PREFS.liftOverlays
    );
    expect(LIFT_OVERLAY_OPTIONS.map(o => o.key).sort()).toEqual(
      Object.keys(DEFAULT_LIFT_OVERLAYS).sort()
    );
    expect(resolvePrefs({}, {}).liftOverlays).toEqual(DEFAULT_LIFT_OVERLAYS);
  });
  it("accepts sparse patches, rejects unknown keys and non-booleans", () => {
    expect(prefsPatchSchema.parse({ liftOverlays: { grid: false } })).toEqual({
      liftOverlays: { grid: false },
    });
    expect(
      prefsPatchSchema.safeParse({ liftOverlays: { grid: 0 } }).success
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ liftOverlays: { unknown: true } }).success
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({ liftOverlays: { grid: null } }).success
    ).toBe(false);
  });
  it("sanitizes invalid stored leaves without discarding valid sibling settings", () => {
    expect(
      sanitizeOverrides({
        liftOverlays: {
          grid: false,
          modelPieces: "no",
          northArrow: true,
          bogus: false,
        },
      })
    ).toEqual({ liftOverlays: { grid: false, northArrow: true } });
    expect(
      resolvePrefs({}, { liftOverlays: { grid: false, northArrow: "bad" } })
        .liftOverlays
    ).toEqual({ ...DEFAULT_LIFT_OVERLAYS, grid: false });
  });
  it("merges company then user per leaf and preserves explicit false", () => {
    const company = { liftOverlays: { grid: false, capacityRings: false } };
    const user = { liftOverlays: { grid: true, northArrow: false } };
    expect(resolvePrefs(company, user).liftOverlays).toEqual({
      ...DEFAULT_LIFT_OVERLAYS,
      grid: true,
      capacityRings: false,
      northArrow: false,
    });
    expect(mergeOverrides(company, user)).toEqual({
      liftOverlays: { grid: true, capacityRings: false, northArrow: false },
    });
    expect(company).toEqual({
      liftOverlays: { grid: false, capacityRings: false },
    });
  });
  it("resets only overlays and does not leak one user's set into another's defaults", () => {
    const a = mergeOverrides(
      {},
      { liftOverlays: { grid: false }, formats: { weight: "lbs" } }
    );
    expect(resetOverrides(a, "liftOverlays")).toEqual({
      formats: { weight: "lbs" },
    });
    const resolved = resolvePrefs({}, a);
    resolved.liftOverlays.northArrow = false;
    expect(resolvePrefs({}, {}).liftOverlays).toEqual(DEFAULT_LIFT_OVERLAYS);
    expect(DEFAULT_LIFT_OVERLAYS.northArrow).toBe(true);
  });
});
