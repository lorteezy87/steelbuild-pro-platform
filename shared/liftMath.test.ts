import { describe, expect, it } from "vitest";
import { defaultLiftPlanData, type LoadChart, type LiftPlanData } from "./lift";
import {
  boomGeometry,
  chartCapacity,
  evaluateLift,
  evaluatePlan,
  issueBlockers,
  poseAt,
  segmentBoxDistance,
  segmentSegmentDistance,
  swingDelta,
  swingPath,
  tableAClearanceFt,
  travelHeight,
} from "./liftMath";
const chart: LoadChart = {
  name: "Test chart",
  source: "Test only",
  configuration: "Test",
  demo: false,
  boomLengths: [80, 100, 120],
  radii: [10, 30, 50, 80],
  capacities: [
    [12000, 10000, 9000],
    [10000, 8000, 7000],
    [8000, 6000, null],
    [4000, 3000, 2000],
  ],
  notes: "",
};
function clean(): LiftPlanData {
  const p = defaultLiftPlanData();
  p.crane.chart = structuredClone(chart);
  p.crane.boomLength = 100;
  p.crane.maxBoomAngle = 90;
  p.crane.boomFootOffset = 0;
  p.crane.boomFootHeight = 0;
  p.crane.deductionsLb = 0;
  p.obstacles = [];
  p.crew.liftDirector = "Qualified director";
  p.lifts[0].pick = { x: 30, y: 0 };
  p.lifts[0].set = { x: 0, y: 30 };
  p.lifts[0].setElevation = 0;
  p.lifts[0].rigging = [];
  p.site.windMph = 10;
  p.site.windLimitMph = 20;
  return p;
}
const xyz = (x: number, y: number, z = 0) => ({ x, y, z });
describe("conservative chart reading", () => {
  it("uses an exact cell", () =>
    expect(chartCapacity(chart, 100, 30)).toEqual({
      grossLb: 8000,
      radiusRow: 30,
      boomCols: [100],
      reason: "ok",
    }));
  it("uses next larger radius", () =>
    expect(chartCapacity(chart, 100, 31).grossLb).toBe(6000));
  it("does not interpolate adjacent boom ratings", () =>
    expect(chartCapacity(chart, 90, 25)).toEqual({
      grossLb: 8000,
      radiusRow: 30,
      boomCols: [80, 100],
      reason: "ok",
    }));
  it("blank adjacent cell is not rated", () =>
    expect(chartCapacity(chart, 110, 50).reason).toBe("not_rated"));
  it("exact blank is not rated", () =>
    expect(chartCapacity(chart, 120, 50).grossLb).toBeNull());
  it.each([
    [9, "below_min_radius"],
    [81, "beyond_max_radius"],
  ])("rejects radius %s", (r, reason) =>
    expect(chartCapacity(chart, 100, Number(r)).reason).toBe(reason)
  );
  it.each([79, 121])("rejects boom %s", l =>
    expect(chartCapacity(chart, l, 30).reason).toBe("boom_out_of_range")
  );
  it("accepts equality within epsilon", () =>
    expect(chartCapacity(chart, 100 + 5e-7, 30 + 5e-7).grossLb).toBe(8000));
  it("outside epsilon advances radius", () =>
    expect(chartCapacity(chart, 100, 30 + 2e-6).grossLb).toBe(6000));
  it("does not rely on longer-boom ratings being smaller", () => {
    const c = structuredClone(chart);
    c.capacities[1] = [5000, 8000, 7000];
    expect(chartCapacity(c, 90, 30).grossLb).toBe(5000);
  });
  it("zero cell is not usable", () => {
    const c = structuredClone(chart);
    c.capacities[1][1] = 0;
    expect(chartCapacity(c, 100, 30).reason).toBe("not_rated");
  });
});
describe("OSHA Table A inclusive boundaries", () => {
  it.each([
    [50, 10],
    [50.1, 15],
    [200, 15],
    [200.1, 20],
    [350, 20],
    [351, 25],
    [500, 25],
    [500.1, 35],
    [750, 35],
    [750.1, 45],
    [1000, 45],
    [1001, null],
    [0, null],
    [NaN, null],
  ])("%s kV requires %s ft", (kv, ft) =>
    expect(tableAClearanceFt(kv)).toBe(ft)
  );
});
describe("geometry and exact distance helpers", () => {
  it("100 ft boom at 50 ft radius is 60 degrees and 86.60 ft high", () => {
    const g = boomGeometry(clean().crane, 100, { x: 50, y: 0 });
    expect(g.theta).toBeCloseTo(60, 8);
    expect(g.tip?.z).toBeCloseTo(86.60254038, 7);
  });
  it("includes offset and foot height", () => {
    const c = clean().crane;
    c.boomFootOffset = 10;
    c.boomFootHeight = 8;
    const g = boomGeometry(c, 100, { x: 60, y: 0 });
    expect(g.foot).toEqual(xyz(10, 0, 8));
    expect(g.tip?.z).toBeCloseTo(94.60254, 5);
  });
  it.each([101, -1])("rejects unreachable geometry %s", r => {
    const c = clean().crane;
    if (r < 0) c.boomFootOffset = 10;
    expect(boomGeometry(c, 100, { x: r, y: 0 }).reachable).toBe(false);
  });
  it("enforces angle limits", () => {
    const c = clean().crane;
    c.maxBoomAngle = 50;
    expect(boomGeometry(c, 100, { x: 50, y: 0 }).reachable).toBe(false);
  });
  it("intersecting segments", () =>
    expect(
      segmentSegmentDistance(xyz(-2, 0), xyz(2, 0), xyz(0, -2), xyz(0, 2))
    ).toBeCloseTo(0));
  it("skew segments", () =>
    expect(
      segmentSegmentDistance(xyz(-2, 0), xyz(2, 0), xyz(0, -2, 3), xyz(0, 2, 3))
    ).toBeCloseTo(3));
  it("parallel segments", () =>
    expect(
      segmentSegmentDistance(xyz(0, 0), xyz(10, 0), xyz(2, 4), xyz(7, 4))
    ).toBeCloseTo(4));
  it("zero-length segments", () =>
    expect(
      segmentSegmentDistance(xyz(0, 0), xyz(0, 0), xyz(3, 4), xyz(3, 4))
    ).toBeCloseTo(5));
  const box = { min: xyz(0, 0), max: xyz(10, 10, 10) };
  it("segment into box", () =>
    expect(segmentBoxDistance(xyz(-10, 5, 5), xyz(20, 5, 5), box)).toBe(0));
  it("parallel segment above box", () =>
    expect(
      segmentBoxDistance(xyz(-10, 5, 13), xyz(20, 5, 13), box)
    ).toBeCloseTo(3));
  it("closest point in segment interior to corner", () =>
    expect(segmentBoxDistance(xyz(-2, 0, 0), xyz(0, -2, 0), box)).toBeCloseTo(
      Math.sqrt(2)
    ));
  it("point outside box", () =>
    expect(segmentBoxDistance(xyz(-3, -4), xyz(-3, -4), box)).toBe(5));
});
describe("polar swing and hoist/swing/lower profile", () => {
  const rad = Math.PI / 180;
  it.each([
    ["short", 20],
    ["cw", -340],
    ["ccw", 20],
  ] as const)("%s crosses 180 seam", (dir, delta) =>
    expect(swingDelta(170 * rad, -170 * rad, dir) / rad).toBeCloseTo(delta)
  );
  it.each([
    ["short", -20],
    ["cw", -20],
    ["ccw", 340],
  ] as const)("%s crosses reverse seam", (dir, delta) =>
    expect(swingDelta(-170 * rad, 170 * rad, dir) / rad).toBeCloseTo(delta)
  );
  it("samples long explicit swing finely", () => {
    const p = clean();
    p.lifts[0].swing = "cw";
    expect(swingPath(p, p.lifts[0]).length).toBeGreaterThanOrEqual(136);
  });
  it("linear radius interpolation", () => {
    const p = clean();
    p.lifts[0].set = { x: 0, y: 60 };
    const path = swingPath(p, p.lifts[0]);
    expect(path[Math.floor(path.length / 2)].radius).toBeCloseTo(45, 0);
  });
  it("travel includes structure tops and clearance", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "Under path",
        a: { x: 19, y: 19 },
        b: { x: 24, y: 24 },
        height: 20,
      },
    ];
    expect(travelHeight(p, p.lifts[0])).toBe(25);
  });
  it("profile starts pick, hoists, swings and lowers to set", () => {
    const p = clean();
    p.lifts[0].setElevation = 20;
    const l = p.lifts[0];
    expect(poseAt(p, l, 0).loadBottomZ).toBe(0);
    expect(poseAt(p, l, 0.1).loadBottomZ).toBe(10);
    expect(poseAt(p, l, 0.5).phase).toBe("swing");
    expect(poseAt(p, l, 1).loadBottomZ).toBe(20);
    expect(poseAt(p, l, 0.9).phase).toBe("lower");
  });
});
describe("checks and issuance", () => {
  it.each([
    [5999, "pass"],
    [6000, "warn"],
    [8000, "warn"],
    [8001, "fail"],
  ] as const)("load %s has capacity level %s", (lb, level) => {
    const p = clean();
    p.lifts[0].loadLb = lb;
    expect(
      evaluateLift(p, p.lifts[0]).checks.find(c => c.id.endsWith(":capacity"))
        ?.level
    ).toBe(level);
  });
  it("adds all rigging and crane deductions once", () => {
    const p = clean();
    p.crane.deductionsLb = 800;
    p.lifts[0].rigging = [
      { id: "a", label: "A", lb: 150 },
      { id: "b", label: "B", lb: 50 },
    ];
    expect(evaluateLift(p, p.lifts[0]).totalLb).toBe(5000);
  });
  it("governing capacity uses entire path", () => {
    const p = clean();
    p.lifts[0].set = { x: 0, y: 50 };
    expect(evaluateLift(p, p.lifts[0]).governing?.capacity.grossLb).toBe(6000);
  });
  it("per-lift boom override", () => {
    const p = clean();
    p.lifts[0].boomLength = 80;
    expect(evaluateLift(p, p.lifts[0]).governing?.capacity.grossLb).toBe(10000);
  });
  it("crafted powerline fails", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "powerline",
        id: "p",
        label: "Line",
        a: { x: 30, y: -10 },
        b: { x: 30, y: 10 },
        height: 40,
        kv: 50,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Power-line clearance violation" && c.level === "fail"
      )
    ).toBe(true);
  });
  it("over 1000 kV fails closed", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "powerline",
        id: "p",
        label: "Line",
        a: { x: 1000, y: 0 },
        b: { x: 1100, y: 0 },
        height: 40,
        kv: 1001,
      },
    ];
    expect(issueBlockers(p).join(" ")).toContain("utility or a registered PE");
  });
  it.each([
    [350, 20],
    [351, 50],
  ])("%s kV gets %s ft work zone notice", (kv, notice) => {
    const p = clean();
    p.obstacles = [
      {
        kind: "powerline",
        id: "p",
        label: "Line",
        a: { x: 110, y: -10 },
        b: { x: 110, y: 10 },
        height: 40,
        kv,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.find(
        c => c.title === "Power-line work-zone notice"
      )?.detail
    ).toContain(`+ ${notice} ft`);
  });
  it("boom into building fails", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "Building",
        a: { x: 5, y: -2 },
        b: { x: 10, y: 2 },
        height: 100,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Boom intersects structure" && c.level === "fail"
      )
    ).toBe(true);
  });
  it("set hook insufficiency fails", () => {
    const p = clean();
    p.lifts[0].setElevation = 100;
    expect(issueBlockers(p).join(" ")).toContain(
      "Set hook height insufficient"
    );
  });
  it("unknown model weight fails", () => {
    const p = clean();
    p.lifts[0].loadSource = "model";
    p.lifts[0].pieces = [{ key: "p", label: "Unknown", lb: null }];
    expect(issueBlockers(p).join(" ")).toContain("Unknown model weight");
  });
  it("wind and bearing fail", () => {
    const p = clean();
    p.site.windMph = 21;
    p.site.maxOutriggerLoadLb = 32000;
    p.site.allowableBearingPsf = 1000;
    const checks = evaluatePlan(p).checks;
    expect(checks.filter(c => c.level === "fail")).toHaveLength(2);
  });
  it("unknown bearing/wind are informative", () => {
    const p = clean();
    p.site.windMph = null;
    expect(evaluatePlan(p).checks.every(c => c.level === "info")).toBe(true);
  });
  it("demo chart blocks issuance", () =>
    expect(issueBlockers(defaultLiftPlanData())).toContain(
      "Replace the fictional demo chart with the actual crane chart."
    ));
  it("clean real-chart plan with director has no blockers", () =>
    expect(issueBlockers(clean())).toEqual([]));
  it("missing lift director blocks", () => {
    const p = clean();
    p.crew.liftDirector = " ";
    expect(issueBlockers(p)).toContain("Enter the qualified lift director.");
  });
  it("no lifts blocks", () => {
    const p = clean();
    p.lifts = [];
    expect(issueBlockers(p).join(" ")).toContain("No lifts");
  });
  it("bad document fails closed", () =>
    expect(issueBlockers({} as LiftPlanData)).toHaveLength(1));
  it("blocker names the affected lift", () => {
    const p = clean();
    p.lifts[0].loadLb = 20000;
    expect(issueBlockers(p).some(x => x.startsWith("Lift 1: Overload"))).toBe(
      true
    );
  });
});

describe("additional site and clearance regressions", () => {
  it("zero-area supplied mats fail closed", () => {
    const p = clean();
    p.site.maxOutriggerLoadLb = 20000;
    p.site.matWidthFt = 0;
    expect(issueBlockers(p).join(" ")).toContain("Invalid mat size");
  });
  it("pressure exactly at allowable is not a failure", () => {
    const p = clean();
    p.site.maxOutriggerLoadLb = 16000;
    p.site.allowableBearingPsf = 1000;
    expect(evaluatePlan(p).checks.find(c => c.id === "bearing")?.level).toBe(
      "pass"
    );
  });
  it("known reaction but missing allowable is information", () => {
    const p = clean();
    p.site.maxOutriggerLoadLb = 16000;
    expect(evaluatePlan(p).checks.find(c => c.id === "bearing")?.level).toBe(
      "info"
    );
  });
  it("wind equal to limit does not fail", () => {
    const p = clean();
    p.site.windMph = 20;
    expect(evaluatePlan(p).checks.find(c => c.id === "wind")?.level).toBe(
      "pass"
    );
  });
  it("hoisting envelope includes line below travel elevation", () => {
    const p = clean();
    p.lifts[0].setElevation = 30;
    p.obstacles = [
      {
        kind: "powerline",
        id: "p",
        label: "Low line",
        a: { x: 30, y: -2 },
        b: { x: 30, y: 2 },
        height: 5,
        kv: 50,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Power-line clearance violation" && c.level === "fail"
      )
    ).toBe(true);
  });
  it("tail footprint overlap warns", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "Tail obstruction",
        a: { x: -6, y: -6 },
        b: { x: -4, y: -4 },
        height: 10,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Tail swing obstruction" && c.level === "warn"
      )
    ).toBe(true);
  });
  it("zone along the swing warns", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "zone",
        id: "s",
        label: "Personnel zone",
        a: { x: 19, y: 19 },
        b: { x: 24, y: 24 },
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Load path crosses zone" && c.level === "warn"
      )
    ).toBe(true);
  });
  it("boom closer than 3 ft but not intersecting warns", () => {
    const p = clean();
    const tip = boomGeometry(p.crane, 100, p.lifts[0].pick).tip!;
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "Near boom",
        a: { x: 30, y: -1 },
        b: { x: 31, y: 1 },
        height: tip.z - 2,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Boom near structure" && c.level === "warn"
      )
    ).toBe(true);
  });
  it("overhead travel-height requirement can fail independently of pick", () => {
    const p = clean();
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "High building",
        a: { x: 19, y: 19 },
        b: { x: 24, y: 24 },
        height: 90,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.some(
        c => c.title === "Travel hook height insufficient" && c.level === "fail"
      )
    ).toBe(true);
  });
  it("radial sampling has at least one interval per foot", () => {
    const p = clean();
    p.lifts[0].pick = { x: 10, y: 0 };
    p.lifts[0].set = { x: 100, y: 0 };
    const path = swingPath(p, p.lifts[0]);
    expect(path.length).toBeGreaterThanOrEqual(91);
    expect(
      path.every(
        (s, i) => !i || Math.abs(s.radius - path[i - 1].radius) <= 1 + 1e-9
      )
    ).toBe(true);
  });
  it("governing lift is the highest percent of its chart", () => {
    const p = clean();
    const second = structuredClone(p.lifts[0]);
    second.id = "second";
    second.loadLb = 6000;
    p.lifts.push(second);
    expect(evaluatePlan(p).governingLift?.liftId).toBe("second");
  });
  it("blank cells on an intermediate conservative radius fail", () => {
    const p = clean();
    p.lifts[0].boomLength = 110;
    p.lifts[0].set = { x: 0, y: 40 };
    expect(issueBlockers(p).join(" ")).toContain("Not rated");
  });
});
