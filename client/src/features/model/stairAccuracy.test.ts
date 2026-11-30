import { describe, expect, it } from "vitest";
import {
  stairEvidence,
  elevationFromNote,
  runFromNote,
  riseFromNote,
  flightWarnings,
  newFlight,
  tracePlanFlight,
  returnFlight,
} from "@shared/stairs";

describe("Harbor drawing accuracy", () => {
  it("reads Stair 3 EQ.RISER total-rise notes", () => {
    const evidence = stairEvidence(["9 EQ.RISER@ 6 13/16 (-3/16)=5'-1 1/8"]);
    expect(evidence.rises).toHaveLength(1);
    expect(riseFromNote(evidence.rises[0])).toEqual({
      rise: 61.125 / 12,
      risers: 9,
    });
  });
  it("preserves standard and CAD-stacked fractional elevation inches", () => {
    for (const note of [
      "EL.+7'-11 5/8\"",
      "EL.+7'-11 5 8 /",
      "el. +7′-11 ⅝″",
    ]) {
      const evidence = stairEvidence([note]);
      expect(evidence.elevations).toHaveLength(1);
      expect(elevationFromNote(evidence.elevations[0])).toBeCloseTo(7.96875);
    }
    expect(elevationFromNote("EL.-0'-6 1/2\"")).toBeCloseTo(-6.5 / 12);
    expect(elevationFromNote("EL.0'-5")).toBeCloseTo(5 / 12);
  });
  it("keeps fractional run totals and rejects contradictory tread equations", () => {
    expect(runFromNote('8 EQ.TREAD@ 11 1/2"=7\'-8"')).toEqual({
      run: 92 / 12,
      risers: 9,
    });
    expect(runFromNote("8T@11=7'-4 1/2\"")).toBeNull();
    expect(runFromNote("13T@11=11'-0")).toBeNull();
    expect(runFromNote("13T@11=11'-11")).toEqual({ run: 143 / 12, risers: 14 });
    expect(runFromNote("8 EQ.TREADS@ 0'-11=7'-4")).toEqual({
      run: 88 / 12,
      risers: 9,
    });
  });
  it("reads Harbor's explicit corrected total rise instead of multiplying rounded risers", () => {
    const note = "14R@ 6 13 16 / (+ 1 4 / '')=7'-11 5 8 /";
    const evidence = stairEvidence([note]);
    expect(evidence.rises).toHaveLength(1);
    expect(riseFromNote(evidence.rises[0])).toEqual({
      rise: 7.96875,
      risers: 14,
    });
    expect(riseFromNote("9R@6 13/16 (+1/8)=5'-1 7/16")).toEqual({
      rise: (61 + 7 / 16) / 12,
      risers: 9,
    });
    const split = stairEvidence([
      "14R@",
      "6",
      "13",
      "16",
      "/",
      "(+",
      "1",
      "4",
      "/",
      "'')=7'-11",
      "5",
      "8",
      "/",
      "6",
      "R3009",
    ]);
    expect(riseFromNote(split.rises[0])).toEqual({ rise: 7.96875, risers: 14 });
  });
  it("flags conflicts with selected drawing evidence rather than silently changing geometry", () => {
    const f = {
      ...newFlight(),
      run: 143 / 12,
      width: 4.5,
      bottom: 0,
      top: 8,
      risers: 14,
      measuredRise: 7.96875,
      measuredTread: 11,
      measuredRisers: 14,
    };
    expect(flightWarnings(f).join(" ")).toMatch(/rise/i);
    expect(flightWarnings({ ...f, top: 7.96875 })).toEqual([]);
    expect(
      flightWarnings({ ...f, top: 7.96875, risers: 15 }).join(" ")
    ).toMatch(/riser count/i);
  });
  it("maps a rotated plan's traced points into a shared origin and measured feet", () => {
    const c = {
      a: [100, 200] as [number, number],
      b: [100, 100] as [number, number],
      length: 10,
      x: 50,
      y: -20,
      heading: 0,
    };
    const r = tracePlanFlight(c, [120, 180], [120, 80])!;
    expect(r.x).toBeCloseTo(52);
    expect(r.y).toBeCloseTo(-22);
    expect(r.run).toBeCloseTo(10);
    expect(r.heading).toBeCloseTo(0);
    expect(tracePlanFlight({ ...c, b: c.a }, [120, 180], [120, 80])).toBeNull();
    expect(
      tracePlanFlight({ ...c, length: 0 }, [120, 180], [120, 80])
    ).toBeNull();
  });
  it("places a return flight at the landing edge and clears inherited measurements", () => {
    const f = {
      ...newFlight(),
      run: 143 / 12,
      width: 4.5,
      bottom: 0,
      top: 7.96875,
      risers: 14,
      heading: 90,
      landingDepth: 4.5,
      measuredRise: 7.96875,
    };
    const next = returnFlight(f, 1, 1)!;
    expect(next.x).toBeCloseTo(-(4.5 + 4 / 12 + 1));
    expect(next.y).toBeCloseTo(143 / 12);
    expect(next.bottom).toBe(f.top);
    expect(next.heading).toBe(-90);
    expect(next.top).toBeNull();
    expect(next.run).toBeNull();
    expect(next.risers).toBeNull();
    expect(next.measuredRise).toBeUndefined();
    expect(next.confirmed).toBe(false);
  });
});
