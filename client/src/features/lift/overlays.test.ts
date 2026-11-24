import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultLiftPlanData, liftPlanDataSchema } from "@shared/lift";
import {
  chartCapacity,
  evaluatePlan,
  issueBlockers,
  overallLevel,
  poseAt,
  totalLiftWeight,
} from "@shared/liftMath";
import { DEFAULT_LIFT_OVERLAYS, type LiftOverlays } from "@shared/prefs";
import { PlanView } from "./PlanView";
import { ElevationView } from "./ElevationView";
import {
  capacityBands,
  capacityLabelRadii,
  LIFT_OVERLAY_OPTIONS,
  viewOverlays,
} from "./overlays";
import { liftReadout } from "./readout";

const off = Object.fromEntries(
  Object.keys(DEFAULT_LIFT_OVERLAYS).map(k => [k, false])
) as LiftOverlays;
function fixture() {
  const plan = defaultLiftPlanData();
  plan.crane.upperWorksHeight = 12;
  plan.lifts[0].loadLb = 14000;
  plan.obstacles.push({
    kind: "powerline",
    id: "line",
    label: "Live feeder",
    kv: 500,
    a: { x: 60, y: -100 },
    b: { x: 60, y: 100 },
    height: 55,
  });
  plan.site.windMph = 25;
  return plan;
}
function draw(
  plan: ReturnType<typeof fixture>,
  overlays: LiftOverlays,
  staticMode = false
) {
  return [
    renderToStaticMarkup(
      createElement(PlanView, {
        plan,
        lift: plan.lifts[0],
        t: 0.5,
        overlays,
        staticMode,
      })
    ),
    renderToStaticMarkup(
      createElement(ElevationView, {
        plan,
        lift: plan.lifts[0],
        t: 0.5,
        overlays,
        staticMode,
      })
    ),
  ];
}

describe("display-only lift overlays", () => {
  it("renders every overlay on/off without altering any liftMath results, issue blockers or the saved document", () => {
    const plan = fixture(),
      stored = JSON.stringify(plan);
    const expected = evaluatePlan(plan),
      blockers = issueBlockers(plan);
    const variants = [
      DEFAULT_LIFT_OVERLAYS,
      off,
      ...LIFT_OVERLAY_OPTIONS.flatMap(({ key }) => [
        { ...DEFAULT_LIFT_OVERLAYS, [key]: false },
        { ...off, [key]: true },
      ]),
    ];
    for (const overlay of variants) {
      const readout = liftReadout(plan, plan.lifts[0], 0.5, expected);
      draw(plan, overlay);
      expect(evaluatePlan(plan)).toEqual(expected);
      expect(issueBlockers(plan)).toEqual(blockers);
      expect(liftReadout(plan, plan.lifts[0], 0.5, expected)).toEqual(readout);
      expect(JSON.stringify(plan)).toBe(stored);
      expect(liftPlanDataSchema.parse(plan)).toEqual(plan);
    }
  });
  it("hides requested drawing layers, never the crane, actual obstacles or editing handles", () => {
    const plan = fixture();
    const [onPlan, onElevation] = draw(plan, DEFAULT_LIFT_OVERLAYS);
    const [offPlan, offElevation] = draw(plan, off);
    for (const key of [
      "grid",
      "chartRadii",
      "capacityRings",
      "criticalZone",
      "swingPath",
      "craneEnvelope",
      "obstacleLabels",
      "powerLineClearance",
      "powerLineWorkZones",
      "dimensions",
    ]) {
      expect(onPlan + onElevation).toContain(`data-lift-overlay="${key}"`);
      expect(offPlan + offElevation).not.toContain(
        `data-lift-overlay="${key}"`
      );
    }
    expect(offPlan).toContain("Crane center");
    expect(offPlan).toContain("Live feeder: endpoint / corner A");
    expect(offElevation).toContain(
      "Radial section; obstacles outside this section remain checked"
    );
  });
  it("keeps print content identical with all overlays on or off", () => {
    const plan = fixture();
    expect(draw(plan, off, true)).toEqual(
      draw(plan, DEFAULT_LIFT_OVERLAYS, true)
    );
    expect(viewOverlays(off, true)).toEqual(
      viewOverlays(DEFAULT_LIFT_OVERLAYS, true)
    );
    expect(viewOverlays(off, true).capacityRings).toBe(false);
    expect(viewOverlays(off, true).powerLineWorkZones).toBe(false);
  });
  it("uses the current boom's conservative chart lookup, never interpolates bands or shades below minimum radius", () => {
    const plan = fixture(),
      lift = plan.lifts[0];
    plan.crane.chart = {
      ...plan.crane.chart,
      radii: [10, 20, 30],
      boomLengths: [50, 70],
      capacities: [
        [20000, 18000],
        [14000, 12000],
        [null, 10000],
      ],
    };
    lift.boomLength = 60;
    const bands = capacityBands(plan, lift);
    expect(bands.map(b => b.capacity.grossLb)).toEqual([18000, 12000, null]);
    expect(bands.map(b => [b.innerRadius, b.radius])).toEqual([
      [10, 10],
      [10, 20],
      [20, 30],
    ]);
    expect(bands[2].critical).toBe(false);
    for (const b of bands)
      expect(b.capacity).toEqual(chartCapacity(plan.crane.chart, 60, b.radius));
  });
  it("culls text below 16 projected pixels, including tight inner radii, without mutating the bands", () => {
    const bands = [30, 10, 12, 14, 18, 20, 26].map(radius => ({ radius }));
    const original = structuredClone(bands);
    expect([...capacityLabelRadii(bands, 2)]).toEqual([10, 18, 26]);
    expect([...capacityLabelRadii(bands, 8)]).toEqual([
      10, 12, 14, 18, 20, 26, 30,
    ]);
    expect([...capacityLabelRadii(bands, 0.1)]).toEqual([10]);
    expect(bands).toEqual(original);
  });
  it("still renders every capacity circle when their labels are culled", () => {
    const plan = fixture();
    plan.crane.chart = {
      ...plan.crane.chart,
      radii: [10, 11, 12, 20],
      boomLengths: [100],
      capacities: [[20000], [19000], [18000], [12000]],
    };
    const [html] = draw(plan, { ...off, capacityRings: true });
    const rings = html.match(
      /data-lift-overlay="capacityRings"[^>]*>(.*?)<\/g><circle/s
    )![1];
    expect(rings.match(/<circle /g)).toHaveLength(4);
    expect(rings.match(/<text /g)).toHaveLength(2);
  });
  it("wraps the fullscreen radial explanation while preserving ordinary and print content", () => {
    const plan = fixture();
    const html = renderToStaticMarkup(
      createElement(ElevationView, {
        plan,
        lift: plan.lifts[0],
        fullHeight: true,
      })
    );
    expect(html).toContain(
      '<tspan x="25">Current radial section only.</tspan>'
    );
    expect(html).toContain(
      '<tspan x="25" dy="14">All obstacles still checked.</tspan>'
    );
    expect(draw(plan, off, true)[1]).toContain(
      "Radial section; obstacles outside this section remain checked"
    );
  });
});

describe("shared normal/fullscreen live readout", () => {
  it.each([0, 0.1, 0.2, 0.5, 0.8, 0.95, 1])(
    "uses canonical radius, angle, chart capacity, gross load, percent and check status at t=%s",
    t => {
      const plan = fixture(),
        lift = plan.lifts[0],
        result = evaluatePlan(plan);
      lift.boomLength = 65;
      const evaluated = evaluatePlan(plan),
        r = liftReadout(plan, lift, t, evaluated);
      expect(r.pose).toEqual(poseAt(plan, lift, t));
      expect(r.capacity).toEqual(
        chartCapacity(plan.crane.chart, 65, r.pose!.radius)
      );
      expect(r.total).toBe(totalLiftWeight(plan, lift));
      expect(r.pct).toBe(
        r.capacity!.grossLb == null
          ? null
          : (r.total / r.capacity!.grossLb) * 100
      );
      expect(r.status).toBe(
        overallLevel([...evaluated.checks, ...evaluated.lifts[0].checks])
      );
      expect(
        result.checks.some(c => c.id === "wind" && c.level === "fail")
      ).toBe(true);
      expect(r.status).toBe("fail");
    }
  );
  it("does not fabricate rated capacities or a pass when the chart or lift is missing", () => {
    const plan = fixture();
    plan.crane.chart.capacities = plan.crane.chart.capacities.map(row =>
      row.map(() => null)
    );
    const result = evaluatePlan(plan);
    const r = liftReadout(plan, plan.lifts[0], 0.5, result);
    expect(r.capacity?.grossLb).toBeNull();
    expect(r.pct).toBeNull();
    expect(r.status).toBe("fail");
    expect(liftReadout(plan, undefined, 0, result)).toEqual({
      pose: null,
      capacity: null,
      total: 0,
      pct: null,
      status: "fail",
    });
  });
});
