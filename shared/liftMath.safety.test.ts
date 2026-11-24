import { describe, expect, it } from "vitest";
import { defaultLiftPlanData, liftPlanDataSchema } from "./lift";
import {
  craneEnvelopeRadius,
  evaluateLift,
  evaluatePlan,
  issueBlockers,
  netLiftWeight,
  poseAt,
  segmentBoxDistance,
  segmentSegmentDistance,
  travelHeight,
} from "./liftMath";

function clean() {
  const p = defaultLiftPlanData();
  Object.assign(p.crane, {
    boomLength: 100,
    maxBoomAngle: 90,
    boomFootOffset: 0,
    boomFootHeight: 0,
    deductionsLb: 0,
  });
  p.crane.chart = {
    name: "Actual entered chart",
    source: "manufacturer",
    configuration: "360",
    demo: false,
    boomLengths: [100],
    radii: [10, 30, 50, 80, 100],
    capacities: [[10000], [10000], [10000], [10000], [10000]],
    notes: "",
  };
  p.obstacles = [];
  p.crew.liftDirector = "Director";
  Object.assign(p.lifts[0], {
    pick: { x: 30, y: 0 },
    set: { x: 0, y: 30 },
    setElevation: 0,
    rigging: [],
  });
  Object.assign(p.site, {
    windMph: 10,
    windLimitMph: 20,
    maxOutriggerLoadLb: 16000,
    matWidthFt: 4,
    matLengthFt: 4,
    allowableBearingPsf: 1000,
  });
  return p;
}

// Reviewer reproductions, retained with local imports and diagnostic logs removed.
describe("independent fail-closed regressions", () => {
  it("blocks a blank chart row crossed between samples", () => {
    const p = clean(),
      l = p.lifts[0];
    p.crane.chart.radii = [20, 20.1, 30];
    p.crane.chart.capacities = [[10000], [null], [10000]];
    l.pick = { x: 20, y: 0 };
    l.set = { x: 30, y: 0 };
    expect(issueBlockers(p).some(b => b.includes("Not rated"))).toBe(true);
  });
  it("blocks an actual power-line violation halfway between angular samples", () => {
    const p = clean(),
      l = p.lifts[0],
      a = Math.PI / 180;
    l.pick = { x: 80, y: 0 };
    l.set = { x: 0, y: 80 };
    p.obstacles = [
      {
        kind: "powerline",
        id: "line",
        label: "50 kV line",
        a: { x: 89.99 * Math.cos(a), y: 89.99 * Math.sin(a) },
        b: { x: 90 * Math.cos(a), y: 90 * Math.sin(a) },
        height: 20,
        kv: 50,
      },
    ];
    const pose = poseAt(p, l, 0.2 + 0.6 / 90),
      o = p.obstacles[0];
    if (o.kind !== "powerline") throw new Error("Expected powerline fixture");
    const x = { ...o.a, z: o.height },
      y = { ...o.b, z: o.height };
    const actual = Math.min(
      segmentSegmentDistance(pose.foot, pose.tip!, x, y),
      segmentSegmentDistance(pose.tip!, pose.hook, x, y),
      segmentSegmentDistance(
        pose.hook,
        { ...pose.hook, z: pose.loadBottomZ },
        x,
        y
      )
    );
    expect(actual).toBeLessThan(10);
    expect(
      issueBlockers(p).some(b => b.includes("Power-line clearance violation"))
    ).toBe(true);
  });
  it("blocks a boom/structure intersection between angular samples", () => {
    const p = clean(),
      l = p.lifts[0],
      a = Math.PI / 180;
    l.pick = { x: 80, y: 0 };
    l.set = { x: 0, y: 80 };
    const x = 60 * Math.cos(a),
      y = 60 * Math.sin(a);
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "Narrow structure",
        a: { x: x - 0.05, y: y - 0.05 },
        b: { x: x + 0.05, y: y + 0.05 },
        height: 50,
      },
    ];
    const pose = poseAt(p, l, 0.2 + 0.6 / 90),
      o = p.obstacles[0];
    if (o.kind !== "structure") throw new Error("Expected structure fixture");
    const actual = segmentBoxDistance(pose.foot, pose.tip!, {
      min: { ...o.a, z: 0 },
      max: { ...o.b, z: o.height },
    });
    expect(actual).toBe(0);
    expect(
      issueBlockers(p).some(b => b.includes("Boom intersects structure"))
    ).toBe(true);
  });
  it("includes the carrier/center of rotation in power-line clearance", () => {
    const p = clean(),
      l = p.lifts[0];
    p.crane.boomFootOffset = 10;
    p.crane.boomFootHeight = 8;
    l.pick = { x: 30, y: 0 };
    l.set = { x: 30, y: 0 };
    p.obstacles = [
      {
        kind: "powerline",
        id: "rear",
        label: "Line over crane rear",
        a: { x: -8, y: -1 },
        b: { x: -8, y: 1 },
        height: 8,
        kv: 50,
      },
    ];
    expect(
      issueBlockers(p).some(b => b.includes("Power-line clearance violation"))
    ).toBe(true);
  });
  it("does not allow model-piece weights to understate total load", () => {
    const p = clean(),
      l = p.lifts[0];
    l.loadSource = "model";
    l.pieces = [{ key: "framing:p", label: "20,000 lb beam", lb: 20000 }];
    l.loadLb = 1000;
    expect(issueBlockers(p).length).toBeGreaterThan(0);
  });
});

describe("derived model net load", () => {
  it("uses the piece sum in total load, every chart percentage and overload checks", () => {
    const p = clean(),
      l = p.lifts[0];
    l.loadSource = "model";
    l.pieces = [
      { key: "a", label: "Beam", lb: 20000 },
      { key: "b", label: "Plate", lb: 1000 },
    ];
    l.loadLb = 1000;
    l.rigging = [{ id: "r", label: "Rigging", lb: 100 }];
    p.crane.deductionsLb = 200;
    const r = evaluateLift(p, l);
    expect(netLiftWeight(l)).toBe(21000);
    expect(r.totalLb).toBe(21300);
    expect(r.samples.every(s => s.pct === 213)).toBe(true);
    expect(r.checks.find(c => c.title === "Overload")?.level).toBe("fail");
    expect(issueBlockers(p).join(" ")).toContain(
      "Net load does not match the selected model pieces"
    );
  });
  it.each([999.49, 1000.51, 2000])(
    "fails a stored load of %s differing by more than half a pound",
    loadLb => {
      const p = clean(),
        l = p.lifts[0];
      Object.assign(l, {
        loadSource: "model",
        loadLb,
        pieces: [{ key: "a", label: "Beam", lb: 1000 }],
      });
      expect(evaluateLift(p, l).totalLb).toBe(1000);
      expect(issueBlockers(p).join(" ")).toContain("Net load does not match");
    }
  );
  it.each([999.5, 1000, 1000.5])(
    "accepts half-pound storage tolerance at %s but still uses the piece sum",
    loadLb => {
      const p = clean(),
        l = p.lifts[0];
      Object.assign(l, {
        loadSource: "model",
        loadLb,
        pieces: [{ key: "a", label: "Beam", lb: 1000 }],
      });
      expect(evaluateLift(p, l).totalLb).toBe(1000);
      expect(issueBlockers(p)).toEqual([]);
    }
  );
  it("keeps unknown model pieces blocking even with a known subtotal", () => {
    const p = clean(),
      l = p.lifts[0];
    Object.assign(l, {
      loadSource: "model",
      loadLb: 1000,
      pieces: [
        { key: "a", label: "Known", lb: 1000 },
        { key: "b", label: "Unknown", lb: null },
      ],
    });
    expect(evaluateLift(p, l).totalLb).toBe(1000);
    expect(issueBlockers(p).join(" ")).toContain("Unknown model weight");
  });
  it("manual and calculator loads remain independent of retained model pieces", () => {
    const p = clean(),
      l = p.lifts[0];
    l.pieces = [{ key: "a", label: "Unused", lb: 20000 }];
    l.loadLb = 1000;
    for (const source of ["manual", "weight_calc"] as const) {
      l.loadSource = source;
      expect(evaluateLift(p, l).totalLb).toBe(1000);
      expect(issueBlockers(p)).toEqual([]);
    }
  });
});

describe("continuous path clearances and chart ranges", () => {
  it("reports a true lower bound for the angular near miss with a known upper-works height", () => {
    const p = clean(),
      l = p.lifts[0],
      a = Math.PI / 180;
    p.crane.upperWorksHeight = 12;
    l.pick = { x: 80, y: 0 };
    l.set = { x: 0, y: 80 };
    p.obstacles = [
      {
        kind: "powerline",
        id: "line",
        label: "Near miss",
        a: { x: 89.99 * Math.cos(a), y: 89.99 * Math.sin(a) },
        b: { x: 90 * Math.cos(a), y: 90 * Math.sin(a) },
        height: 20,
        kv: 50,
      },
    ];
    const r = evaluateLift(p, l);
    expect(r.minPowerLineClearance).toBeLessThanOrEqual(9.99);
    expect(r.checks.find(c => c.id.endsWith(":line-line"))?.level).toBe("fail");
  });
  it("raises travel above a narrow structure between swing chords", () => {
    const p = clean(),
      l = p.lifts[0],
      a = Math.PI / 180;
    l.pick = { x: 80, y: 0 };
    l.set = { x: 0, y: 80 };
    const x = 80 * Math.cos(a),
      y = 80 * Math.sin(a);
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "Narrow top",
        a: { x: x - 0.001, y: y - 0.001 },
        b: { x: x + 0.001, y: y + 0.001 },
        height: 20,
      },
    ];
    expect(travelHeight(p, l)).toBe(25);
    expect(evaluateLift(p, l).travelHeight).toBe(poseAt(p, l, 0.5).loadBottomZ);
  });
  it("fails a load/structure intersection during hoisting rather than warning", () => {
    const p = clean(),
      l = p.lifts[0];
    l.setElevation = 30;
    p.obstacles = [
      {
        kind: "structure",
        id: "s",
        label: "At pick",
        a: { x: 29.9, y: -0.1 },
        b: { x: 30.1, y: 0.1 },
        height: 1,
      },
    ];
    expect(
      evaluateLift(p, l).checks.find(
        c => c.title === "Load intersects structure"
      )?.level
    ).toBe("fail");
    expect(issueBlockers(p).join(" ")).toContain("Load intersects structure");
  });
  it("governing capacity includes a low rated row crossed in either radial direction", () => {
    for (const reverse of [false, true]) {
      const p = clean(),
        l = p.lifts[0];
      p.crane.chart.radii = [20, 20.1, 20.2, 30];
      p.crane.chart.capacities = [[10000], [3000], [2000], [10000]];
      l.pick = { x: reverse ? 30 : 20, y: 0 };
      l.set = { x: reverse ? 20 : 30, y: 0 };
      const r = evaluateLift(p, l);
      expect(r.governing?.capacity.grossLb).toBe(2000);
      expect(r.governing?.pct).toBe(200);
      expect(issueBlockers(p).join(" ")).toContain("Overload");
    }
  });
  it("blocks a descending radial path that crosses a blank row", () => {
    const p = clean(),
      l = p.lifts[0];
    p.crane.chart.radii = [20, 20.1, 30];
    p.crane.chart.capacities = [[10000], [null], [10000]];
    l.pick = { x: 30, y: 0 };
    l.set = { x: 20, y: 0 };
    expect(issueBlockers(p).join(" ")).toContain("Not rated");
  });
  it("keeps clear distant power lines passable when the equipment envelope is known", () => {
    const p = clean();
    p.crane.upperWorksHeight = 12;
    p.obstacles = [
      {
        kind: "powerline",
        id: "line",
        label: "Far line",
        a: { x: 200, y: -10 },
        b: { x: 200, y: 10 },
        height: 20,
        kv: 50,
      },
    ];
    expect(
      evaluateLift(p, p.lifts[0]).checks.find(
        c => c.title === "Power-line clearance"
      )?.level
    ).toBe("pass");
    expect(issueBlockers(p)).toEqual([]);
  });
  it.each(["radial", "mixed", "long clockwise", "hoist and lower"] as const)(
    "bounds every dense pose on a %s trajectory",
    trajectory => {
      const p = clean(),
        l = p.lifts[0];
      p.crane.upperWorksHeight = 12;
      l.pick = { x: 80, y: 0 };
      l.set = trajectory === "radial" ? { x: 30, y: 0 } : { x: 0, y: 30 };
      if (trajectory === "long clockwise") l.swing = "cw";
      if (trajectory === "hoist and lower") {
        l.pickElevation = 5;
        l.setElevation = 30;
      }
      const a = { x: 60, y: -5, z: 20 },
        b = { x: 60, y: 5, z: 20 };
      p.obstacles = [
        {
          kind: "powerline",
          id: "line",
          label: "Test line",
          a,
          b,
          height: 20,
          kv: 50,
        },
      ];
      const result = evaluateLift(p, l);
      let actual = Infinity;
      for (let i = 0; i <= 1000; i++) {
        const pose = poseAt(p, l, i / 1000);
        actual = Math.min(
          actual,
          segmentSegmentDistance(pose.foot, pose.tip!, a, b),
          segmentSegmentDistance(pose.tip!, pose.hook, a, b),
          segmentSegmentDistance(
            pose.hook,
            { ...pose.hook, z: pose.loadBottomZ },
            a,
            b
          )
        );
      }
      expect(result.minPowerLineClearance).not.toBeNull();
      expect(result.minPowerLineClearance!).toBeLessThanOrEqual(actual + 1e-9);
      if (actual < 10)
        expect(
          result.checks.find(c => c.id.endsWith(":line-line"))?.level
        ).toBe("fail");
    }
  );
});

describe("carrier, counterweight and outrigger envelope", () => {
  it("allows old plans to parse but blocks power-line checks until upper-works height is entered", () => {
    const p = clean();
    expect(p.crane.upperWorksHeight).toBeUndefined();
    expect(liftPlanDataSchema.safeParse(p).success).toBe(true);
    p.obstacles = [
      {
        kind: "powerline",
        id: "line",
        label: "Far line",
        a: { x: 200, y: 0 },
        b: { x: 210, y: 0 },
        height: 20,
        kv: 50,
      },
    ];
    const r = evaluateLift(p, p.lifts[0]);
    expect(
      r.checks.some(
        c => c.level === "pass" && c.title.startsWith("Power-line clearance")
      )
    ).toBe(false);
    expect(issueBlockers(p).join(" ")).toContain(
      "Enter the crane upper-works height"
    );
  });
  it("includes rear equipment clearance when upper-works height is supplied", () => {
    const p = clean(),
      l = p.lifts[0];
    Object.assign(p.crane, {
      boomFootOffset: 10,
      boomFootHeight: 8,
      upperWorksHeight: 12,
    });
    l.pick = l.set = { x: 30, y: 0 };
    p.obstacles = [
      {
        kind: "powerline",
        id: "rear",
        label: "Rear line",
        a: { x: -8, y: -1 },
        b: { x: -8, y: 1 },
        height: 8,
        kv: 50,
      },
    ];
    const r = evaluateLift(p, l);
    expect(r.minPowerLineClearance).toBe(0);
    expect(
      r.checks.find(c => c.title === "Power-line clearance violation")?.level
    ).toBe("fail");
    expect(r.checks.some(c => c.id.endsWith(":upper-works-height"))).toBe(
      false
    );
  });
  it("uses the outrigger half-diagonal when it exceeds the tail swing", () => {
    const p = clean(),
      l = p.lifts[0];
    Object.assign(p.crane, {
      upperWorksHeight: 12,
      tailSwing: 1,
      outriggerSpread: { length: 80, width: 60 },
    });
    l.pick = l.set = { x: 30, y: 0 };
    p.obstacles = [
      {
        kind: "powerline",
        id: "rear",
        label: "Rear line",
        a: { x: -55, y: -1 },
        b: { x: -55, y: 1 },
        height: 8,
        kv: 50,
      },
    ];
    expect(evaluateLift(p, l).minPowerLineClearance).toBe(5);
    expect(issueBlockers(p).join(" ")).toContain(
      "Power-line clearance violation"
    );
  });
  it.each(["tail", "outrigger"] as const)(
    "includes the %s envelope in the work-zone reach",
    kind => {
      const p = clean(),
        l = p.lifts[0];
      Object.assign(p.crane, {
        upperWorksHeight: 12,
        minBoomAngle: 70,
        tailSwing: kind === "tail" ? 50 : 1,
        outriggerSpread:
          kind === "outrigger"
            ? { length: 80, width: 60 }
            : { length: 2, width: 2 },
      });
      l.pick = l.set = { x: 30, y: 0 };
      expect(craneEnvelopeRadius(p.crane)).toBe(50);
      p.obstacles = [
        {
          kind: "powerline",
          id: "rear",
          label: "Envelope line",
          a: { x: -65, y: -1 },
          b: { x: -65, y: 1 },
          height: 8,
          kv: 50,
        },
      ];
      expect(
        evaluateLift(p, l).checks.find(
          c => c.title === "Power-line work-zone notice"
        )?.detail
      ).toContain("+ 20 ft");
    }
  );
  it("normal clean non-demo lift with director and ground inputs has no blockers", () => {
    const p = clean();
    expect(evaluatePlan(p).level).toBe("pass");
    expect(issueBlockers(p)).toEqual([]);
  });
});
