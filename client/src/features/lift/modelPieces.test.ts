import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MPiece } from "@/features/model/space";
import type { ImportedPiece } from "@shared/modelImport";
import { defaultLiftPlanData } from "@shared/lift";
import { issueBlockers } from "@shared/liftMath";
import { DEFAULT_LIFT_OVERLAYS } from "@shared/prefs";
import { hasLiftModelPosition, mergeLiftModelPieces } from "./modelPieces";
import { liftFromPieces } from "./modelLoad";
import { PlanView } from "./PlanView";

const drawing: MPiece = {
  key: "framing:a",
  rid: "r",
  pid: "a",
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
};
const imported = (patch: Partial<ImportedPiece> = {}): ImportedPiece => ({
  key: "ifc:0000000000000000000001",
  guid: "0000000000000000000001",
  fingerprint: "f",
  importId: 1,
  importName: "Steel model",
  ifcType: "IFCBEAM",
  name: "Beam name",
  pieceMark: "IFC-B1",
  profile: "W12X26",
  material: null,
  lengthFt: 20,
  weightLb: 800,
  storey: "Roof",
  centre: [40, 60, 35],
  ...patch,
});

describe("drawing and imported lift piece merge", () => {
  it("preserves drawing pieces by identity and adds an IFC centre marker with only the supplied weight", () => {
    const p = imported(),
      merged = mergeLiftModelPieces([drawing], [p]);
    expect(merged[0]).toBe(drawing);
    expect(merged[1].key).toBe(p.key);
    expect(merged[1].mark).toBe("IFC-B1");
    expect(merged[1].lb).toBe(800);
    expect(merged[1].p0).toEqual([40, 60]);
    expect(merged[1].p1).toEqual([40, 60]);
    expect(merged[1].z).toBe(35);
    expect(merged[1].shape.d).toBe(0); // No invented section depth.
    expect(hasLiftModelPosition(merged[1])).toBe(true);
  });
  it("uses name when piece mark is missing, never infers weight from the profile", () => {
    const merged = mergeLiftModelPieces(
      [],
      [imported({ pieceMark: null, weightLb: null })]
    );
    expect(merged[0].mark).toBe("Beam name");
    expect(merged[0].lb).toBeNull();
    const plan = defaultLiftPlanData(),
      lift = liftFromPieces(plan, merged, [merged[0].key]);
    expect(lift.pieces[0].key).toBe(merged[0].key);
    expect(lift.pieces[0].lb).toBeNull();
    expect(issueBlockers({ ...plan, lifts: [lift] }).join(" ")).toContain(
      "Unknown model weight"
    );
  });
  it("keeps missing centres selectable but not drawable or used in assembly coordinates", () => {
    const merged = mergeLiftModelPieces(
      [drawing],
      [imported({ centre: null })]
    );
    expect(hasLiftModelPosition(merged[1])).toBe(false);
    const lift = liftFromPieces(defaultLiftPlanData(), merged, [
      drawing.key,
      merged[1].key,
    ]);
    expect(lift.pieces).toHaveLength(2);
    // Model/IFC weights are hints until the planner verifies them.
    expect(lift.loadLb).toBe(0);
    expect(lift.pieces.reduce((n, p) => n + (p.estimateLb ?? 0), 0)).toBe(1320);
    expect(lift.set).toEqual({ x: 10, y: 0 });
    expect(lift.setElevation).toBe(29);
  });
  it.each([
    new Error("NOT_IMPLEMENTED"),
    new Error("Forbidden"),
    new Error("Network unavailable"),
  ])("treats any query error as no imported pieces", error => {
    const original = [drawing];
    expect(mergeLiftModelPieces(original, [imported()], error)).toBe(original);
    expect(mergeLiftModelPieces(original, undefined, error)).toBe(original);
  });
  it("keeps existing drawing-only load and geometry behavior", () => {
    const merged = mergeLiftModelPieces([drawing], []);
    const lift = liftFromPieces(defaultLiftPlanData(), merged, ["a"]);
    // Model/IFC weights are hints until the planner verifies them.
    expect(lift.loadLb).toBe(0);
    expect(lift.pieces.reduce((n, p) => n + (p.estimateLb ?? 0), 0)).toBe(520);
    expect(lift.set).toEqual({ x: 10, y: 0 });
    expect(lift.setElevation).toBe(29);
    expect(lift.loadHeight).toBe(1);
  });
  it("deduplicates imported keys, preserves IFC handoffs and sums known weights once", () => {
    const p = imported(),
      merged = mergeLiftModelPieces([drawing], [p, { ...p, weightLb: 900 }]);
    expect(merged).toHaveLength(2);
    const lift = liftFromPieces(defaultLiftPlanData(), merged, [p.key, p.key]);
    expect(lift.pieces).toHaveLength(1);
    // Model/IFC weights are hints until the planner verifies them.
    expect(lift.loadLb).toBe(0);
    expect(lift.pieces.reduce((n, p) => n + (p.estimateLb ?? 0), 0)).toBe(900);
    expect(lift.set).toEqual({ x: 40, y: 60 });
    expect(lift.setElevation).toBe(35);
  });
  it("draws imported centre points only when the model overlay is enabled", () => {
    const plan = defaultLiftPlanData(),
      model = mergeLiftModelPieces([], [imported()]);
    const draw = (enabled: boolean) =>
      renderToStaticMarkup(
        createElement(PlanView, {
          plan,
          lift: plan.lifts[0],
          model,
          overlays: { ...DEFAULT_LIFT_OVERLAYS, modelPieces: enabled },
        })
      );
    expect(draw(true)).toContain('data-lift-overlay="modelPieces"');
    expect(draw(true)).toContain("IFC centre only");
    expect(draw(false)).not.toContain("IFC centre only");
  });
});
