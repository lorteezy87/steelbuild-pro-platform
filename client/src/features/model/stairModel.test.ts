import { describe, expect, it } from "vitest";
import {
  newFlight,
  flightErrors,
  stairEvidence,
  elevationFromNote,
  runFromNote,
  stairFlightsSchema,
} from "@shared/stairs";
import { buildStairs } from "./stairModel";
import { buildBatches } from "./three/buildBatches";
import { MemberGeometry } from "./three/geometry";
import { MD } from "./domain";
import { MS } from "./space";
import { project } from "./fixtures";

const flight = () => ({
  ...newFlight(),
  name: "Measured flight",
  run: 143 / 12,
  width: 4.5,
  bottom: 0,
  top: 7 + 11.625 / 12,
  risers: 14,
  landingDepth: 4.5,
});
describe("drawing-based stair reconstruction", () => {
  it("reads fragmented Harbor elevation, tread and riser notes without guessing their view", () => {
    const r = stairEvidence([
      "LANDING",
      "EL.",
      "7'-11",
      "5",
      "8",
      "/",
      "13T@",
      "11''=11'-11''",
      "14R@",
      "6",
      "13",
      "16",
      "/",
    ]);
    expect(r.elevations).toHaveLength(1);
    expect(elevationFromNote(r.elevations[0])).toBeCloseTo(7 + 11.625 / 12);
    expect(runFromNote(r.runs[0])).toEqual({ run: 143 / 12, risers: 14 });
    expect(r.risers).toEqual([14]);
    expect(elevationFromNote("EL.+16'-6")).toBe(16.5);
    expect(elevationFromNote("EL.0")).toBe(0);
  });
  it("keeps missing elevations unknown and renders no invented flight", () => {
    expect(flightErrors(newFlight()).length).toBeGreaterThan(0);
    expect(buildStairs([newFlight()]).pieces).toEqual([]);
    expect(buildStairs([{ ...flight(), top: null }]).pieces).toEqual([]);
  });
  it("uses N-1 treads for N risers and closes the last rise at the top landing", () => {
    const f = flight(),
      m = buildStairs([f]),
      t = m.pieces.filter(p => p.seq === "Treads");
    expect(t).toHaveLength(13);
    expect(t[0].z).toBeCloseTo(f.top / 14);
    expect(t.at(-1)!.z).toBeCloseTo((f.top * 13) / 14);
    expect(m.pieces.find(p => p.seq === "Landings")!.z).toBe(f.top);
    expect(m.pieces.filter(p => p.seq === "Stringers")).toHaveLength(2);
  });
  it("renders sloped stringers and vertical rail posts with finite geometry and bounds", () => {
    const m = buildStairs([flight()]);
    const built = buildBatches(m, { accelerate: false });
    expect(built.bounds.max[2]).toBeGreaterThan(flight().top + 3);
    expect(built.pieceBounds).toHaveLength(m.pieces.length);
    for (const batch of built.steel)
      expect([...batch.position].every(Number.isFinite)).toBe(true);
    const member = m.pieces.find(p => p.seq === "Stringers")!;
    expect(member.endZ).toBeGreaterThan(member.z);
    const factory = new MemberGeometry();
    const g = factory.piece(member)!;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z).toBeGreaterThan(7);
    g.dispose();
    factory.dispose();
  });
  it("rotates and translates flights without altering measured run or elevation", () => {
    const m = buildStairs([{ ...flight(), x: 25, y: -8, heading: 90 }]);
    const p = m.pieces.find(p => p.seq === "Stringers")!;
    expect(p.p1[1] - p.p0[1]).toBeCloseTo(143 / 12);
    expect(p.p1[0] - p.p0[0]).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(flight().top / 28);
  });
  it("uses specified thicknesses below the measured walking surfaces and marks conflicting evidence unreviewed", () => {
    const f = {
      ...flight(),
      confirmed: true,
      measuredRise: 9,
      treadThickness: 3,
      landingThickness: 4,
    };
    const m = buildStairs([f]);
    expect(m.pieces.every(p => p.st === "auto")).toBe(true);
    const tread = m.pieces.find(p => p.seq === "Treads")!;
    expect(tread.shape.d).toBe(3);
    const landing = m.pieces.find(p => p.seq === "Landings")!;
    const factory = new MemberGeometry(),
      g = factory.piece(landing)!;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z).toBeCloseTo(f.top);
    expect(g.boundingBox!.min.z).toBeCloseTo(f.top - 4 / 12);
    g.dispose();
    factory.dispose();
  });
  it("does not inflate thin tread pans to the old 1.2-inch minimum", () => {
    const f = { ...flight(), treadThickness: 0.25 };
    const tread = buildStairs([f]).pieces.find(p => p.seq === "Treads")!;
    const factory = new MemberGeometry(),
      g = factory.piece(tread)!;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z - g.boundingBox!.min.z).toBeCloseTo(
      0.25 / 12,
      5
    );
    g.dispose();
    factory.dispose();
  });
  it("rejects impossible dimensions and duplicate IDs; preserves stairs through settings cleaning", () => {
    const f = flight();
    expect(flightErrors({ ...f, run: -1 })).not.toHaveLength(0);
    expect(flightErrors({ ...f, top: 0 })).not.toHaveLength(0);
    expect(flightErrors({ ...f, wall: 1.1 })).not.toHaveLength(0);
    expect(stairFlightsSchema.safeParse([f, f]).success).toBe(false);
    expect(
      MD.cleanSettings({ ...MD.noSettings(), stairs: [f] }).stairs
    ).toEqual([f]);
  });
  it("does not flatten elevation sheets or stair plans into an ordinary framing model", () => {
    const { sheets, recs } = project();
    const r = recs[0];
    const source = sheets.find(s => s.id === r.sid)!;
    for (const [title, why] of [
      ["STAIR 1 PLAN", /Stair builder/],
      ["STAIR 2 ELEVATION", /Stair builder/],
      ["ISOMETRIC VIEW", /^isometric view — reference only/],
    ] as const) {
      const m = MS.build([{ ...source, title }], [r], MD.noSettings());
      expect(m.pieces).toHaveLength(0);
      expect(m.unplaced[0].why).toMatch(why);
      if (!/STAIR/.test(title)) expect(m.unplaced[0].why).not.toMatch(/Stair/i);
    }
  });
});
