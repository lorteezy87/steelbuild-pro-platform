import { describe, expect, it } from "vitest";
import { defaultLiftPlanData } from "@shared/lift";
import type { MPiece } from "@/features/model/space";
import { liftFromPieces } from "./modelLoad";
import { issueBlockers } from "@shared/liftMath";
const piece = (key: string, overrides: Partial<MPiece> = {}): MPiece => ({
  key,
  rid: "r",
  pid: key,
  sid: 1,
  sheet: "S1",
  rev: 1,
  pg: 1,
  a: [0, 0, 1, 1],
  g: 0,
  lvl: "L1",
  seq: "",
  k: "beam",
  mark: "B1",
  size: "W12X26",
  len: 20,
  st: "ok",
  lb: 520,
  tone: "ok",
  p0: [0, 0],
  p1: [20, 0],
  z: 30,
  noElev: false,
  shape: { t: "I", d: 12, b: 8 },
  ...overrides,
});
describe("model to lift handoff", () => {
  it("normalizes framing keys and sums known weights once", () => {
    const l = liftFromPieces(
      defaultLiftPlanData(),
      [piece("framing:a")],
      ["a", "a"]
    );
    expect(l.loadSource).toBe("model");
    // Model weight is a hint, never a verified weight: the load stays 0 and issue stays blocked.
    expect(l.loadLb).toBe(0);
    expect(l.pieces[0]).toMatchObject({ lb: null, estimateLb: 520 });
    expect(l.pieces).toHaveLength(1);
    expect(l.pieces[0].label).toBe("B1 · W12X26 · S1");
  });
  it("uses endpoint centroid and lowest bottom elevation", () => {
    const l = liftFromPieces(
      defaultLiftPlanData(),
      [
        piece("framing:a"),
        piece("manual:b", {
          p0: [20, 20],
          p1: [40, 20],
          z: 40,
          endZ: 25,
          lb: 300,
        }),
      ],
      ["a", "manual:b"]
    );
    expect(l.set).toEqual({ x: 20, y: 10 });
    expect(l.setElevation).toBe(24);
    expect(l.loadHeight).toBe(16);
    expect(l.loadLb).toBe(0);
    expect(l.pieces.map(p => p.estimateLb)).toEqual([520, 300]);
  });
  it("preserves unknown weights", () => {
    const l = liftFromPieces(
      defaultLiftPlanData(),
      [piece("harbor:a", { lb: null })],
      ["harbor:a"]
    );
    expect(l.pieces[0].lb).toBeNull();
    expect(l.loadLb).toBe(0);
  });
  it("keeps weights the planner already verified when the selection changes", () => {
    const first = liftFromPieces(
      defaultLiftPlanData(),
      [piece("framing:a"), piece("framing:b")],
      ["a"]
    );
    const verified = [{ ...first.pieces[0], lb: 610 }];
    const l = liftFromPieces(
      defaultLiftPlanData(),
      [piece("framing:a"), piece("framing:b")],
      ["a", "b"],
      "Lift",
      verified
    );
    expect(l.pieces.map(p => p.lb)).toEqual([610, null]);
    expect(l.loadLb).toBe(610);
  });
  it("cannot be issued on model estimates alone", () => {
    const plan = defaultLiftPlanData();
    plan.crane.chart = { ...plan.crane.chart, demo: false };
    plan.crew.liftDirector = "Test director";
    plan.lifts = [liftFromPieces(plan, [piece("framing:a")], ["a"])];
    expect(issueBlockers(plan).join(" ")).toMatch(/weight/i);
  });
  it("does not silently drop missing current model keys", () => {
    const l = liftFromPieces(defaultLiftPlanData(), [], ["missing"]);
    expect(l.pieces[0].lb).toBeNull();
    expect(l.pieces[0].label).toContain("missing from current model");
  });
});
