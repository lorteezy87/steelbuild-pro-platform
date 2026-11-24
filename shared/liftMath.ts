/** Planning aid only; US feet/lb. Load footprint is a POINT, boom is a centerline.
 * Clearance checks bound the continuous hoist/swing/lower path, not just snapshots.
 * No deflection, dynamics, boom/load width or manufacturer procedures are modeled.
 */
import {
  liftPlanDataSchema,
  type LiftPlanData,
  type Lift,
  type LoadChart,
  type XY,
  type Crane,
} from "./lift";
export const EPS = 1e-6;
const RAD = Math.PI / 180;
const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
export type XYZ = { x: number; y: number; z: number };
export type CheckLevel = "pass" | "info" | "warn" | "fail";
export type LiftCheck = {
  id: string;
  level: CheckLevel;
  title: string;
  detail: string;
  liftId?: string;
};
export type ChartCapacity = {
  grossLb: number | null;
  radiusRow: number | null;
  boomCols: number[];
  reason:
    | "ok"
    | "below_min_radius"
    | "beyond_max_radius"
    | "boom_out_of_range"
    | "not_rated";
};
export function chartCapacity(
  chart: LoadChart,
  boomLengthFt: number,
  radiusFt: number
): ChartCapacity {
  const out = (
    reason: ChartCapacity["reason"],
    row: number | null = null,
    cols: number[] = [],
    grossLb: number | null = null
  ): ChartCapacity => ({ grossLb, radiusRow: row, boomCols: cols, reason });
  const rs = chart.radii,
    bs = chart.boomLengths;
  if (!Number.isFinite(radiusFt) || !rs.length) return out("not_rated");
  if (radiusFt < rs[0] - EPS) return out("below_min_radius");
  if (radiusFt > rs[rs.length - 1] + EPS) return out("beyond_max_radius");
  const r = rs.findIndex(v => v >= radiusFt - EPS);
  if (
    !Number.isFinite(boomLengthFt) ||
    !bs.length ||
    boomLengthFt < bs[0] - EPS ||
    boomLengthFt > bs[bs.length - 1] + EPS
  )
    return out("boom_out_of_range", rs[r]);
  const exact = bs.findIndex(v => Math.abs(v - boomLengthFt) <= EPS),
    upper = bs.findIndex(v => v > boomLengthFt);
  const indices = exact >= 0 ? [exact] : [upper - 1, upper],
    cols = indices.map(i => bs[i]),
    values = indices.map(i => chart.capacities[r]?.[i]);
  if (values.some(v => v == null || !Number.isFinite(v) || v <= 0))
    return out("not_rated", rs[r], cols);
  return out("ok", rs[r], cols, Math.min(...(values as number[])));
}
export function tableAClearanceFt(kv: number): number | null {
  if (!Number.isFinite(kv) || kv <= 0 || kv > 1000) return null;
  return kv <= 50
    ? 10
    : kv <= 200
      ? 15
      : kv <= 350
        ? 20
        : kv <= 500
          ? 25
          : kv <= 750
            ? 35
            : 45;
}
const sub = (a: XYZ, b: XYZ): XYZ => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});
const dot = (a: XYZ, b: XYZ) => a.x * b.x + a.y * b.y + a.z * b.z;
const lerp3 = (a: XYZ, b: XYZ, t: number): XYZ => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
export function pointSegmentDistance(p: XYZ, a: XYZ, b: XYZ): number {
  const d = sub(b, a),
    n = dot(d, d),
    q = lerp3(a, b, n > 0 ? clamp(dot(sub(p, a), d) / n) : 0),
    v = sub(p, q);
  return Math.sqrt(dot(v, v));
}
/** Exact finite 3D segment distance, including zero length and parallel segments. */
export function segmentSegmentDistance(a: XYZ, b: XYZ, c: XYZ, d: XYZ): number {
  const u = sub(b, a),
    v = sub(d, c),
    w = sub(a, c),
    aa = dot(u, u),
    bb = dot(u, v),
    cc = dot(v, v),
    dd = dot(u, w),
    ee = dot(v, w),
    den = aa * cc - bb * bb;
  let best = Math.min(
    pointSegmentDistance(a, c, d),
    pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b),
    pointSegmentDistance(d, a, b)
  );
  if (den > Number.EPSILON * aa * cc) {
    const s = (bb * ee - cc * dd) / den,
      t = (aa * ee - bb * dd) / den;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
      const q = sub(lerp3(a, b, s), lerp3(c, d, t));
      best = Math.min(best, Math.sqrt(dot(q, q)));
    }
  }
  return best;
}
export type Box3 = { min: XYZ; max: XYZ };
/** Exact segment/AABB distance. Squared distance is piecewise quadratic between slab crossings. */
export function segmentBoxDistance(a: XYZ, b: XYZ, box: Box3): number {
  // Scalar arithmetic avoids thousands of temporary vectors/axis arrays per live edit.
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z,
    { min, max } = box,
    ts = [0, 1];
  const cross = (start: number, delta: number, lo: number, hi: number) => {
    if (Math.abs(delta) <= 1e-12) return;
    const t0 = (lo - start) / delta,
      t1 = (hi - start) / delta;
    if (t0 > 0 && t0 < 1) ts.push(t0);
    if (t1 > 0 && t1 < 1) ts.push(t1);
  };
  cross(a.x, dx, min.x, max.x);
  cross(a.y, dy, min.y, max.y);
  cross(a.z, dz, min.z, max.z);
  ts.sort((x, y) => x - y);
  const sq = (t: number) => {
    const x = a.x + dx * t,
      y = a.y + dy * t,
      z = a.z + dz * t;
    return (
      (x - clamp(x, min.x, max.x)) ** 2 +
      (y - clamp(y, min.y, max.y)) ** 2 +
      (z - clamp(z, min.z, max.z)) ** 2
    );
  };
  let best = Infinity;
  for (let i = 0; i < ts.length - 1; i++) {
    const lo = ts[i],
      hi = ts[i + 1],
      mid = (lo + hi) / 2,
      x = a.x + dx * mid,
      y = a.y + dy * mid,
      z = a.z + dz * mid,
      bx = x < min.x ? min.x : x > max.x ? max.x : null,
      by = y < min.y ? min.y : y > max.y ? max.y : null,
      bz = z < min.z ? min.z : z > max.z ? max.z : null,
      A =
        (bx == null ? 0 : dx * dx) +
        (by == null ? 0 : dy * dy) +
        (bz == null ? 0 : dz * dz),
      B =
        (bx == null ? 0 : dx * (a.x - bx)) +
        (by == null ? 0 : dy * (a.y - by)) +
        (bz == null ? 0 : dz * (a.z - bz));
    best = Math.min(
      best,
      sq(lo),
      sq(hi),
      sq(A > 0 ? clamp(-B / A, lo, hi) : mid)
    );
    if (best === 0) return 0;
  }
  return Math.sqrt(best);
}
export function boomGeometry(crane: Crane, boomLengthFt: number, position: XY) {
  const dx = position.x - crane.position.x,
    dy = position.y - crane.position.y,
    radius = Math.hypot(dx, dy),
    slewAngle = Math.atan2(dy, dx),
    h = radius - crane.boomFootOffset,
    L = boomLengthFt;
  const foot: XYZ = {
    x: crane.position.x + crane.boomFootOffset * Math.cos(slewAngle),
    y: crane.position.y + crane.boomFootOffset * Math.sin(slewAngle),
    z: crane.boomFootHeight,
  };
  const theta =
    Number.isFinite(L) && L > 0 && h >= -EPS && h <= L + EPS
      ? Math.acos(clamp(h / L)) / RAD
      : null;
  const reason =
    theta == null
      ? "Horizontal foot-to-tip distance is outside 0…boom length."
      : theta < crane.minBoomAngle - EPS || theta > crane.maxBoomAngle + EPS
        ? "Boom angle is outside the crane's configured limits."
        : null;
  const tip =
    theta == null
      ? null
      : { ...position, z: crane.boomFootHeight + L * Math.sin(theta * RAD) };
  return {
    radius,
    theta,
    slewAngle,
    foot,
    tip,
    hookMax: tip ? tip.z - crane.tipToHookMin : null,
    reachable: reason == null,
    reason,
  };
}
export function swingDelta(
  start: number,
  end: number,
  swing: Lift["swing"]
): number {
  const tau = Math.PI * 2,
    ccw = (((end - start) % tau) + tau) % tau;
  if (Math.abs(ccw) < 1e-12) return 0;
  return swing === "ccw"
    ? ccw
    : swing === "cw"
      ? ccw - tau
      : ccw > Math.PI
        ? ccw - tau
        : ccw;
}
export function swingPath(
  plan: LiftPlanData,
  lift: Lift
): { t: number; x: number; y: number; radius: number; slewAngle: number }[] {
  const c = plan.crane.position,
    r0 = Math.hypot(lift.pick.x - c.x, lift.pick.y - c.y),
    r1 = Math.hypot(lift.set.x - c.x, lift.set.y - c.y),
    a0 = Math.atan2(lift.pick.y - c.y, lift.pick.x - c.x),
    a1 = Math.atan2(lift.set.y - c.y, lift.set.x - c.x),
    da = swingDelta(a0, a1, lift.swing);
  const n = Math.max(
    24,
    Math.ceil(Math.abs(da) / (2 * RAD)),
    Math.ceil(Math.abs(r1 - r0))
  );
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n,
      r = r0 + (r1 - r0) * t,
      a = a0 + da * t;
    return {
      t,
      x: c.x + r * Math.cos(a),
      y: c.y + r * Math.sin(a),
      radius: r,
      slewAngle: a,
    };
  });
}
/** Radius and unwrapped azimuth interpolate monotonically on the polar swing. */
function pathPoint(path: ReturnType<typeof swingPath>, center: XY, t: number) {
  const first = path[0],
    last = path[path.length - 1],
    radius = first.radius + (last.radius - first.radius) * t,
    slewAngle = first.slewAngle + (last.slewAngle - first.slewAngle) * t;
  return {
    t,
    radius,
    slewAngle,
    x: center.x + radius * Math.cos(slewAngle),
    y: center.y + radius * Math.sin(slewAngle),
  };
}
/** Include every chart row crossed by the continuous radius range, not just snapshots.
 * The endpoints plus these rows evaluate every constant chart-rating interval. */
function chartPath(plan: LiftPlanData, path: ReturnType<typeof swingPath>) {
  const first = path[0].radius,
    last = path[path.length - 1].radius;
  if (first === last) return path;
  const times = new Set(path.map(p => p.t));
  for (const r of plan.crane.chart.radii)
    if (r >= Math.min(first, last) && r <= Math.max(first, last))
      times.add((r - first) / (last - first));
  return [...times]
    .sort((a, b) => a - b)
    .map(t => pathPoint(path, plan.crane.position, t));
}
/** Distance is 1-Lipschitz in geometry displacement. Never return a sampled minimum
 * as a path clearance: d(t0) - delta is a LOWER bound throughout each interval.
 * On reaching the displacement/depth/work cap, unresolved bounds remain low (fail closed). */
function clearanceLowerBound<T>(
  times: number[],
  at: (t: number) => T,
  distance: (p: T) => number,
  displacement: (a: T, b: T) => number,
  required: number
): number {
  let refinements = 0;
  const visit = (
    t0: number,
    t1: number,
    p0: T,
    p1: T,
    d0: number,
    d1: number,
    depth: number
  ): number => {
    if (!Number.isFinite(d0) || !Number.isFinite(d1) || d0 === 0 || d1 === 0)
      return 0;
    const delta = displacement(p0, p1),
      // Monotone endpoint displacement bounds apply from either end of the interval.
      lower = Math.max(0, Math.max(d0, d1) - delta);
    if (!Number.isFinite(delta)) return 0;
    if (
      lower >= required ||
      delta <= 0.05 ||
      depth >= 16 ||
      refinements >= 1024
    )
      return lower;
    refinements++;
    const mid = (t0 + t1) / 2,
      p = at(mid),
      d = distance(p),
      left = visit(t0, mid, p0, p, d0, d, depth + 1);
    return left === 0
      ? 0
      : Math.min(left, visit(mid, t1, p, p1, d, d1, depth + 1));
  };
  let minimum = Infinity,
    p0 = at(times[0]),
    d0 = distance(p0);
  for (let i = 1; i < times.length; i++) {
    const p1 = at(times[i]),
      d1 = distance(p1);
    minimum = Math.min(
      minimum,
      visit(times[i - 1], times[i], p0, p1, d0, d1, 0)
    );
    if (minimum === 0) return 0;
    p0 = p1;
    d0 = d1;
  }
  return Number.isFinite(minimum) ? minimum : 0;
}
const polarDisplacement = (
  a: { radius: number; slewAngle: number },
  b: { radius: number; slewAngle: number }
) =>
  Math.max(a.radius, b.radius) * Math.abs(b.slewAngle - a.slewAngle) +
  Math.abs(b.radius - a.radius);
/** Segment points move no farther than the largest endpoint bound. Phases must be split:
 * radius, azimuth, tip height and load/hook height are then each monotone. */
function poseDisplacement(
  crane: Crane,
  a: LiftPose,
  b: LiftPose,
  geometry: "boom" | "load" | "all"
) {
  const horizontal = polarDisplacement(a, b),
    load = horizontal + Math.abs(b.loadBottomZ - a.loadBottomZ);
  if (geometry === "load") return load;
  if (!a.tip || !b.tip) return Infinity;
  const boom = Math.max(
    Math.abs(crane.boomFootOffset) * Math.abs(b.slewAngle - a.slewAngle),
    horizontal + Math.abs(b.tip.z - a.tip.z)
  );
  return geometry === "boom" ? boom : Math.max(boom, load);
}
export function craneEnvelopeRadius(crane: Crane): number {
  return Math.max(
    crane.tailSwing,
    Math.hypot(crane.outriggerSpread.length, crane.outriggerSpread.width) / 2
  );
}
const boxOf = (o: { a: XY; b: XY; height: number }): Box3 => ({
  min: { x: Math.min(o.a.x, o.b.x), y: Math.min(o.a.y, o.b.y), z: 0 },
  max: { x: Math.max(o.a.x, o.b.x), y: Math.max(o.a.y, o.b.y), z: o.height },
});
/** Conservative continuous polar path/rectangle clearance, including between chords. */
function planPathClearance(
  plan: LiftPlanData,
  path: ReturnType<typeof swingPath>,
  box: Box3
) {
  return clearanceLowerBound(
    [0, 1],
    t => pathPoint(path, plan.crane.position, t),
    p =>
      Math.hypot(
        p.x - clamp(p.x, box.min.x, box.max.x),
        p.y - clamp(p.y, box.min.y, box.max.y)
      ),
    polarDisplacement,
    EPS
  );
}
/** Bottom of load travels level; raise it over every possibly intersected structure. */
export function travelHeight(
  plan: LiftPlanData,
  lift: Lift,
  path = swingPath(plan, lift)
): number {
  let height = Math.max(lift.pickElevation, lift.setElevation);
  for (const o of plan.obstacles)
    if (o.kind === "structure") {
      const b = boxOf(o);
      b.min.z = -1;
      b.max.z = 1;
      if (planPathClearance(plan, path, b) <= EPS)
        height = Math.max(height, o.height + lift.travelClearance);
    }
  return height;
}
export type LiftPose = {
  hook: XYZ;
  loadBottomZ: number;
  boomAngle: number | null;
  slewAngle: number;
  radius: number;
  phase: "hoist" | "swing" | "lower";
  tip: XYZ | null;
  foot: XYZ;
  hookMax: number | null;
  requiredHook: number;
  reachable: boolean;
};
/** Timeline: 20% hoist, 60% swing, 20% lower. t is normalized 0…1. */
export function poseAt(plan: LiftPlanData, lift: Lift, t: number): LiftPose {
  const path = swingPath(plan, lift),
    travel = travelHeight(plan, lift, path);
  return preparedPoseAt(plan, lift, t, path, travel);
}
/** Reuse the path and travel height during adaptive checks; keep azimuth unwrapped. */
function preparedPoseAt(
  plan: LiftPlanData,
  lift: Lift,
  t: number,
  path: ReturnType<typeof swingPath>,
  travel: number
): LiftPose {
  const v = clamp(t),
    phase = v < 0.2 ? "hoist" : v > 0.8 ? "lower" : "swing",
    s = clamp((v - 0.2) / 0.6),
    first = path[0],
    last = path[path.length - 1],
    a = first.slewAngle + (last.slewAngle - first.slewAngle) * s,
    r = first.radius + (last.radius - first.radius) * s;
  const p = {
      x: plan.crane.position.x + r * Math.cos(a),
      y: plan.crane.position.y + r * Math.sin(a),
    },
    loadBottomZ =
      phase === "hoist"
        ? lift.pickElevation + ((travel - lift.pickElevation) * v) / 0.2
        : phase === "lower"
          ? travel + ((lift.setElevation - travel) * (v - 0.8)) / 0.2
          : travel;
  const requiredHook = loadBottomZ + lift.loadHeight + lift.riggingHeight,
    g = boomGeometry(plan.crane, lift.boomLength ?? plan.crane.boomLength, p);
  return {
    hook: { ...p, z: requiredHook },
    loadBottomZ,
    boomAngle: g.theta,
    slewAngle: a,
    radius: r,
    phase,
    tip: g.tip,
    foot: g.foot,
    hookMax: g.hookMax,
    requiredHook,
    reachable: g.reachable,
  };
}
export type LiftSample = {
  t: number;
  x: number;
  y: number;
  radius: number;
  theta: number | null;
  tip: XYZ | null;
  foot: XYZ;
  hookMax: number | null;
  requiredHook: number;
  capacity: ChartCapacity;
  pct: number | null;
  reachable: boolean;
  reason: string | null;
  minPowerLineClearance: number | null;
};
export type LiftEvaluation = {
  liftId: string;
  samples: LiftSample[];
  governing: LiftSample | null;
  totalLb: number;
  travelHeight: number;
  checks: LiftCheck[];
  level: CheckLevel;
  minPowerLineClearance: number | null;
};
const rank: Record<CheckLevel, number> = { pass: 0, info: 1, warn: 2, fail: 3 };
export const overallLevel = (checks: LiftCheck[]): CheckLevel =>
  checks.reduce<CheckLevel>(
    (a, b) => (rank[b.level] > rank[a] ? b.level : a),
    "pass"
  );
/** Unknown model pieces separately fail closed; the known sum is never understated. */
export function netLiftWeight(lift: Lift): number {
  return lift.loadSource === "model"
    ? lift.pieces.reduce((sum, p) => sum + (p.lb ?? 0), 0)
    : lift.loadLb;
}
export function totalLiftWeight(plan: LiftPlanData, lift: Lift) {
  return (
    netLiftWeight(lift) +
    lift.rigging.reduce((s, r) => s + r.lb, 0) +
    plan.crane.deductionsLb
  );
}
export function evaluateLift(plan: LiftPlanData, lift: Lift): LiftEvaluation {
  const path = swingPath(plan, lift),
    travel = travelHeight(plan, lift, path),
    L = lift.boomLength ?? plan.crane.boomLength,
    totalLb = totalLiftWeight(plan, lift),
    checks: LiftCheck[] = [];
  // Share prepared poses across obstacles and split exactly at hoist/swing/lower boundaries.
  // Refinement is driven by the clearance proof, not by display sample spacing.
  const times = [0, 0.2, 0.8, 1],
    poses = new Map<number, LiftPose>(),
    at = (t: number) => {
      let p = poses.get(t);
      if (!p) {
        p = preparedPoseAt(plan, lift, t, path, travel);
        poses.set(t, p);
      }
      return p;
    };
  const add = (id: string, level: CheckLevel, title: string, detail: string) =>
    checks.push({
      id: `${lift.id}:${id}`,
      liftId: lift.id,
      level,
      title,
      detail,
    });
  const samples: LiftSample[] = chartPath(plan, path).map(p => {
    const g = boomGeometry(plan.crane, L, p),
      capacity = chartCapacity(plan.crane.chart, L, p.radius);
    return {
      t: p.t,
      x: p.x,
      y: p.y,
      radius: p.radius,
      theta: g.theta,
      tip: g.tip,
      foot: g.foot,
      hookMax: g.hookMax,
      requiredHook: travel + lift.loadHeight + lift.riggingHeight,
      capacity,
      pct: capacity.grossLb == null ? null : (totalLb / capacity.grossLb) * 100,
      reachable: g.reachable,
      reason: g.reason,
      minPowerLineClearance: null,
    };
  });
  const unrated = samples.find(s => s.capacity.reason !== "ok");
  if (unrated)
    add(
      "chart",
      "fail",
      "Not rated",
      `Chart is not rated at radius ${unrated.radius.toFixed(2)} ft / boom ${L} ft (${unrated.capacity.reason}). Never interpolate.`
    );
  else
    add(
      "chart",
      "pass",
      "Chart rated",
      "The entire continuous radius range is rated, including every crossed chart row; larger radius / smaller adjacent rating used."
    );
  const unreachable = samples.find(s => !s.reachable);
  if (unreachable)
    add(
      "reach",
      "fail",
      "Unreachable geometry",
      `At radius ${unreachable.radius.toFixed(2)} ft: ${unreachable.reason}`
    );
  const governing = samples.reduce<LiftSample | null>(
      (a, s) =>
        !a ||
        (s.capacity.grossLb == null ? -1 : s.capacity.grossLb) <
          (a.capacity.grossLb == null ? -1 : a.capacity.grossLb)
          ? s
          : a,
      null
    ),
    pct = governing?.pct;
  if (pct != null)
    add(
      "capacity",
      pct > 100 ? "fail" : pct >= plan.criticalPct ? "warn" : "pass",
      pct > 100
        ? "Overload"
        : pct >= plan.criticalPct
          ? "Critical lift"
          : "Capacity",
      `${pct.toFixed(2)}% of gross chart: ${totalLb.toFixed(0)} lb including rigging and crane deductions. Critical threshold ${plan.criticalPct}%.${pct >= plan.criticalPct ? " Critical-lift procedures are required." : ""}`
    );
  const pick = samples[0],
    set = samples[samples.length - 1];
  for (const [label, s, bottom] of [
    ["Pick", pick, lift.pickElevation],
    ["Set", set, lift.setElevation],
  ] as const) {
    const required = bottom + lift.loadHeight + lift.riggingHeight;
    if (s.hookMax == null || s.hookMax + EPS < required)
      add(
        `hook-${label}`,
        "fail",
        `${label} hook height insufficient`,
        `Required ${required.toFixed(2)} ft; maximum ${s.hookMax?.toFixed(2) ?? "unreachable"} ft.`
      );
  }
  const low = samples.find(
    s => s.hookMax == null || s.hookMax + EPS < s.requiredHook
  );
  add(
    "hook-travel",
    low ? "fail" : "pass",
    low ? "Travel hook height insufficient" : "Hook height",
    `Load bottom travel elevation ${travel.toFixed(2)} ft; required hook ${(travel + lift.loadHeight + lift.riggingHeight).toFixed(2)} ft. Load footprint is treated as a point.`
  );
  if (
    lift.loadSource === "model" &&
    (!lift.pieces.length || lift.pieces.some(p => p.lb == null))
  )
    add(
      "unknown-weight",
      "fail",
      "Unknown model weight",
      "Every selected model piece must have a known, verified weight."
    );
  if (
    lift.loadSource === "model" &&
    Math.abs(lift.loadLb - netLiftWeight(lift)) > 0.5
  )
    add(
      "model-load-mismatch",
      "fail",
      "Net load does not match the selected model pieces",
      `Stored ${lift.loadLb.toFixed(2)} lb; selected known pieces ${netLiftWeight(lift).toFixed(2)} lb. Checks use the piece sum, not the stored net load.`
    );
  if (
    plan.obstacles.some(o => o.kind === "powerline") &&
    plan.crane.upperWorksHeight == null
  )
    add(
      "upper-works-height",
      "fail",
      "Power-line clearance cannot be evaluated",
      "Enter the crane upper-works height above grade (top of house, counterweight and cab); the carrier/outrigger envelope cannot be verified without it."
    );
  for (const o of plan.obstacles) {
    if (o.kind === "structure") {
      const b = boxOf(o),
        distance = clearanceLowerBound(
          times,
          at,
          p => (p.tip ? segmentBoxDistance(p.foot, p.tip, b) : 0),
          (a, b) => poseDisplacement(plan.crane, a, b, "boom"),
          EPS
        );
      if (distance <= EPS)
        add(
          `boom-${o.id}`,
          "fail",
          "Boom intersects structure",
          `${o.label}: continuous-path centerline clearance lower bound ${distance.toFixed(2)} ft; intersection occurs or cannot be ruled out.`
        );
      else if (distance < 3)
        add(
          `boom-${o.id}`,
          "warn",
          "Boom near structure",
          `${o.label}: continuous-path centerline clearance lower bound ${distance.toFixed(2)} ft (<3 ft).`
        );
      const loadDistance = clearanceLowerBound(
        times,
        at,
        p =>
          Math.hypot(
            p.hook.x - clamp(p.hook.x, b.min.x, b.max.x),
            p.hook.y - clamp(p.hook.y, b.min.y, b.max.y),
            Math.max(
              0,
              b.min.z - p.loadBottomZ - lift.loadHeight,
              p.loadBottomZ - b.max.z
            )
          ),
        (a, b) => poseDisplacement(plan.crane, a, b, "load"),
        EPS
      );
      if (loadDistance <= EPS)
        add(
          `load-${o.id}`,
          "fail",
          "Load intersects structure",
          `${o.label}: continuous-path point-footprint load clearance lower bound ${loadDistance.toFixed(2)} ft; intersection occurs or cannot be ruled out.`
        );
      const center = { ...plan.crane.position, z: 0 },
        flat = { ...b, max: { ...b.max, z: 0 } };
      if (
        segmentBoxDistance(center, center, flat) <=
        plan.crane.tailSwing + EPS
      )
        add(
          `tail-${o.id}`,
          "warn",
          "Tail swing obstruction",
          `${o.label} overlaps the counterweight tail-swing circle.`
        );
    } else if (o.kind === "zone") {
      const b = {
        min: { x: Math.min(o.a.x, o.b.x), y: Math.min(o.a.y, o.b.y), z: -1 },
        max: { x: Math.max(o.a.x, o.b.x), y: Math.max(o.a.y, o.b.y), z: 1 },
      };
      if (planPathClearance(plan, path, b) <= EPS)
        add(
          `zone-${o.id}`,
          "warn",
          "Load path crosses zone",
          `${o.label}: secure / review the restricted area before lifting.`
        );
    } else {
      const a = { ...o.a, z: o.height },
        b = { ...o.b, z: o.height },
        required = tableAClearanceFt(o.kv);
      if (required == null)
        add(
          `line-${o.id}`,
          "fail",
          "Power-line clearance cannot be evaluated",
          `${o.label}: clearance must be set by the utility or a registered PE qualified in power transmission and distribution (over 1,000 kV).`
        );
      const height = plan.crane.upperWorksHeight,
        envelopeRadius = craneEnvelopeRadius(plan.crane),
        // Unknown height has no finite upper bound: planar clearance is a safe lower
        // bound for an arbitrarily tall cylinder, NOT an assumed equipment height.
        envelope = Math.max(
          0,
          (height == null
            ? pointSegmentDistance(
                { ...plan.crane.position, z: 0 },
                { ...o.a, z: 0 },
                { ...o.b, z: 0 }
              )
            : segmentSegmentDistance(
                a,
                b,
                { ...plan.crane.position, z: 0 },
                { ...plan.crane.position, z: height }
              )) - envelopeRadius
        ),
        moving = clearanceLowerBound(
          times,
          at,
          p =>
            p.tip
              ? Math.min(
                  segmentSegmentDistance(p.foot, p.tip, a, b),
                  segmentSegmentDistance(p.tip, p.hook, a, b),
                  segmentSegmentDistance(
                    p.hook,
                    { x: p.hook.x, y: p.hook.y, z: p.loadBottomZ },
                    a,
                    b
                  )
                )
              : 0,
          (a, b) => poseDisplacement(plan.crane, a, b, "all"),
          required ?? Infinity
        ),
        minimum = Math.min(envelope, moving);
      // These are conservative whole-path bounds, not point-in-time clearances.
      for (const s of samples)
        s.minPowerLineClearance = Math.min(
          s.minPowerLineClearance ?? Infinity,
          minimum
        );
      if (required != null)
        add(
          `line-${o.id}`,
          minimum < required || height == null ? "fail" : "pass",
          minimum < required
            ? "Power-line clearance violation"
            : height == null
              ? "Power-line clearance cannot be evaluated"
              : "Power-line clearance",
          `${o.label} (${o.kv} kV): continuous-path clearance lower bound ${minimum.toFixed(2)} ft, including carrier/counterweight/outriggers; OSHA Table A requires ${required} ft. Violations or unresolved bounds fail.${height == null ? " Upper-works height is missing; enter it before clearance can be verified." : ""}`
        );
      const maxRadius = Math.max(
          0,
          envelopeRadius,
          Math.abs(plan.crane.boomFootOffset),
          plan.crane.boomFootOffset +
            L * Math.cos(plan.crane.minBoomAngle * RAD)
        ),
        notice = o.kv > 350 ? 50 : 20;
      if (
        pointSegmentDistance(
          { ...plan.crane.position, z: 0 },
          { ...o.a, z: 0 },
          { ...o.b, z: 0 }
        ) <=
        maxRadius + notice + EPS
      )
        add(
          `work-zone-${o.id}`,
          "warn",
          "Power-line work-zone notice",
          `${o.label} is within maximum equipment reach (including carrier/counterweight/outriggers) + ${notice} ft. Apply OSHA 1926.1408(a)(2) / 1926.1409 work-zone planning, encroachment prevention and required procedures; Table A alone is not authorization.`
        );
    }
  }
  const minPower = samples.reduce(
    (v, s) => Math.min(v, s.minPowerLineClearance ?? Infinity),
    Infinity
  );
  return {
    liftId: lift.id,
    samples,
    governing,
    totalLb,
    travelHeight: travel,
    checks,
    level: overallLevel(checks),
    minPowerLineClearance: Number.isFinite(minPower) ? minPower : null,
  };
}
export function evaluatePlan(plan: LiftPlanData) {
  const lifts = plan.lifts.map(l => evaluateLift(plan, l)),
    checks: LiftCheck[] = [],
    s = plan.site;
  if (!plan.lifts.length)
    checks.push({
      id: "no-lifts",
      level: "fail",
      title: "No lifts",
      detail: "Add at least one lift.",
    });
  if (s.windMph == null || s.windLimitMph == null)
    checks.push({
      id: "wind",
      level: "info",
      title: "Wind unknown",
      detail:
        "Enter measured wind and the manufacturer's wind limit; monitor gusts and load sail area.",
    });
  else
    checks.push({
      id: "wind",
      level: s.windMph > s.windLimitMph ? "fail" : "pass",
      title: s.windMph > s.windLimitMph ? "Wind exceeds limit" : "Wind",
      detail: `${s.windMph} mph measured / ${s.windLimitMph} mph limit. Verify gusts and load-specific limits.`,
    });
  const area = (s.matWidthFt ?? 0) * (s.matLengthFt ?? 0);
  if (
    s.maxOutriggerLoadLb != null &&
    s.matWidthFt != null &&
    s.matLengthFt != null &&
    area <= 0
  ) {
    checks.push({
      id: "bearing",
      level: "fail",
      title: "Invalid mat size",
      detail:
        "A supplied outrigger reaction requires positive mat width and length; bearing pressure cannot be evaluated with zero area.",
    });
  } else if (s.maxOutriggerLoadLb != null && area > 0) {
    const pressure = s.maxOutriggerLoadLb / area;
    checks.push({
      id: "bearing",
      level:
        s.allowableBearingPsf == null
          ? "info"
          : pressure > s.allowableBearingPsf
            ? "fail"
            : "pass",
      title:
        s.allowableBearingPsf == null
          ? "Allowable bearing unknown"
          : pressure > s.allowableBearingPsf
            ? "Ground bearing exceeds allowable"
            : "Ground bearing",
      detail: `${pressure.toFixed(0)} psf = ${s.maxOutriggerLoadLb} lb / ${area.toFixed(2)} ft². Allowable ${s.allowableBearingPsf ?? "not provided"} psf. Verify mat adequacy and supporting soil.`,
    });
  } else
    checks.push({
      id: "bearing",
      level: "info",
      title: "Ground bearing unknown",
      detail:
        "Enter the manufacturer's highest single outrigger reaction and positive mat dimensions; confirm allowable bearing with the site engineer.",
    });
  const governingLift = lifts.reduce<LiftEvaluation | null>(
    (a, l) =>
      !a || (l.governing?.pct ?? Infinity) > (a.governing?.pct ?? Infinity)
        ? l
        : a,
    null
  );
  return {
    lifts,
    checks,
    level: overallLevel([...checks, ...lifts.flatMap(l => l.checks)]),
    governingLift,
  };
}
/** Fail-closed: malformed documents, fictional chart, no lifts, any failing check, no director. */
export function issueBlockers(plan: LiftPlanData): string[] {
  const parsed = liftPlanDataSchema.safeParse(plan);
  if (!parsed.success)
    return [
      "The lift plan is invalid; correct all document validation errors before issuing.",
    ];
  try {
    const p = parsed.data,
      blockers: string[] = [];
    if (p.crane.chart.demo)
      blockers.push(
        "Replace the fictional demo chart with the actual crane chart."
      );
    if (!p.crew.liftDirector.trim())
      blockers.push("Enter the qualified lift director.");
    const result = evaluatePlan(p);
    for (const check of [
      ...result.checks,
      ...result.lifts.flatMap(l => l.checks),
    ])
      if (check.level === "fail")
        blockers.push(
          `${check.liftId ? `${p.lifts.find(l => l.id === check.liftId)?.name ?? "Lift"}: ` : ""}${check.title}. ${check.detail}`
        );
    return blockers;
  } catch {
    return ["Lift checks could not be completed; this plan cannot be issued."];
  }
}
