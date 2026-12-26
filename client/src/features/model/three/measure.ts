import * as THREE from "three";

/**
 * Point-to-point measuring on the 3D model. Pure geometry and text here; the viewer owns input and
 * drawing. All coordinates are model feet, z up.
 */

/** What the measured point locked onto. */
export type SnapKind = "corner" | "edge" | "surface" | "ground";
export type MeasurePoint = { p: [number, number, number]; snap: SnapKind };
export type Measurement = { id: number; a: MeasurePoint; b: MeasurePoint };

/** Screen distance (CSS pixels) within which a corner wins over the surface point under the cursor. */
export const CORNER_SNAP_PX = 12;
/** Screen distance within which a point on a real edge wins over the surface point. */
export const EDGE_SNAP_PX = 8;
/** Shorter than this (feet) is a double click on one spot, not a measurement. */
export const MIN_MEASURE_FT = 1 / 192;

export const SNAP_LABELS: Record<SnapKind, string> = {
  corner: "Corner",
  edge: "Edge",
  surface: "Surface",
  ground: "Ground",
};

type ToScreen = (point: THREE.Vector3) => THREE.Vector2 | null;

const closestOnSegment = (
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3
) => {
  const ab = b.clone().sub(a);
  const t = THREE.MathUtils.clamp(
    p.clone().sub(a).dot(ab) / Math.max(1e-12, ab.lengthSq()),
    0,
    1
  );
  return a.clone().addScaledVector(ab, t);
};

/** Crease angle above which a shared side of two triangles is a real edge (matches EDGE_ANGLE). */
export const FEATURE_ANGLE = 35;

/**
 * Whether the side a-b of a triangle with the given normal is a real edge, given the normal of the
 * triangle on the other side of it (null when there is none: an open boundary, which is an edge).
 * A seam between two triangles of one flat or gently curved face is not: snapping there would move
 * the point onto an invisible line in the middle of a flange or an imported face.
 */
export function isFeatureEdge(
  normal: THREE.Vector3,
  neighbour: THREE.Vector3 | null
): boolean {
  if (!neighbour) return true;
  return (
    Math.abs(normal.dot(neighbour)) <
    Math.cos(THREE.MathUtils.degToRad(FEATURE_ANGLE))
  );
}

/** Decides whether a side of the hit triangle is a real edge of the model. */
export type EdgeTest = (a: THREE.Vector3, b: THREE.Vector3) => boolean;

/**
 * The point to measure from, given the surface point under the cursor and the triangle it lies on.
 * A triangle corner within CORNER_SNAP_PX wins; else the nearest point on a side that `isEdge`
 * accepts, within EDGE_SNAP_PX; else the surface point itself.
 */
export function snapPoint(
  hit: THREE.Vector3,
  triangle: [THREE.Vector3, THREE.Vector3, THREE.Vector3] | null,
  cursor: THREE.Vector2,
  toScreen: ToScreen,
  isEdge: EdgeTest
): { point: THREE.Vector3; snap: SnapKind } {
  if (!triangle) return { point: hit.clone(), snap: "surface" };
  let best: { point: THREE.Vector3; px: number } | null = null;
  for (const corner of triangle) {
    const screen = toScreen(corner);
    if (!screen) continue;
    const px = screen.distanceTo(cursor);
    if (px <= CORNER_SNAP_PX && (!best || px < best.px))
      best = { point: corner.clone(), px };
  }
  if (best) return { point: best.point, snap: "corner" };
  for (let i = 0; i < 3; i++) {
    const a = triangle[i],
      b = triangle[(i + 1) % 3];
    if (!isEdge(a, b)) continue;
    const onEdge = closestOnSegment(hit, a, b),
      screen = toScreen(onEdge);
    if (!screen) continue;
    const px = screen.distanceTo(cursor);
    if (px <= EDGE_SNAP_PX && (!best || px < best.px))
      best = { point: onEdge, px };
  }
  if (best) return { point: best.point, snap: "edge" };
  return { point: hit.clone(), snap: "surface" };
}

export type MeasureParts = {
  /** Straight-line distance. */
  total: number;
  /** Distance in plan (x and y). */
  horizontal: number;
  /** Rise or drop, always positive. */
  vertical: number;
  dx: number;
  dy: number;
};

export function measureParts(
  a: readonly number[],
  b: readonly number[]
): MeasureParts {
  const dx = Math.abs(b[0] - a[0]),
    dy = Math.abs(b[1] - a[1]),
    dz = Math.abs(b[2] - a[2]);
  return {
    total: Math.hypot(dx, dy, dz),
    horizontal: Math.hypot(dx, dy),
    vertical: dz,
    dx,
    dy,
  };
}

/** Below this, a component is noise from snapping to a surface, not a real offset (1/32 inch). */
const NOISE_FT = 1 / 384;

/**
 * The second line under a measurement: plan and vertical components, shown only when both exist
 * (a level beam or a plumb column needs no breakdown).
 */
export function componentsText(
  parts: MeasureParts,
  format: (feet: number) => string
): string | null {
  if (parts.horizontal < NOISE_FT || parts.vertical < NOISE_FT) return null;
  return `Horiz ${format(parts.horizontal)} · Vert ${format(parts.vertical)}`;
}

/** Plain-text line for copying a measurement elsewhere (an RFI, an email). */
export function measurementLine(
  m: Measurement,
  index: number,
  format: (feet: number) => string
): string {
  const parts = measureParts(m.a.p, m.b.p);
  const extra = componentsText(parts, format);
  return `${index + 1}. ${format(parts.total)}${extra ? ` (${extra})` : ""}`;
}

/**
 * Uploaded geometry is stored as 32-bit numbers in the file's own coordinates, so a corner far from the
 * file's origin sits on a coarser grid. This is the spacing of that grid, in feet, at the farthest
 * coordinate of the model (`farthest` in file units, `toFeet` the upload's scale).
 */
export function storageStepFt(farthest: number, toFeet: number): number {
  const reach = Math.abs(farthest);
  if (!Number.isFinite(reach) || reach === 0) return 0;
  return Math.pow(2, Math.floor(Math.log2(reach)) - 23) * Math.abs(toFeet);
}
/** A length between two stored corners can be off by about two grid steps. */
export const measureDoubtFt = (farthest: number, toFeet: number) =>
  2 * storageStepFt(farthest, toFeet);
/** Past this (1/32 inch) the measuring panel says how far off a length can be. */
export const MEASURE_DOUBT_WARN_FT = 1 / 384;
/** "3/16 in": a small doubt rounded up to the next sixteenth of an inch. */
export const sixteenthsText = (feet: number) => {
  let n = Math.max(1, Math.ceil(feet * 12 * 16 - 1e-9)),
    d = 16;
  const whole = Math.floor(n / 16);
  n -= whole * 16;
  while (n && n % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  return [whole || "", n ? `${n}/${d}` : ""].filter(Boolean).join(" ") + " in";
};
