import type { Lift, LiftPlanData } from "@shared/lift";
import { chartCapacity, totalLiftWeight } from "@shared/liftMath";
import { DEFAULT_LIFT_OVERLAYS, type LiftOverlays } from "@shared/prefs";

export const LIFT_OVERLAY_OPTIONS: {
  key: keyof LiftOverlays;
  label: string;
}[] = [
  { key: "grid", label: "Grid and scale bar" },
  { key: "chartRadii", label: "Chart radius rings" },
  { key: "capacityRings", label: "Capacity rings · current boom" },
  { key: "criticalZone", label: "Critical-lift zone" },
  { key: "swingPath", label: "Swing path" },
  { key: "craneEnvelope", label: "Crane envelope · tail / outriggers" },
  { key: "obstacleLabels", label: "Obstacle labels and heights" },
  { key: "powerLineClearance", label: "Power-line Table A clearance" },
  { key: "powerLineWorkZones", label: "Power-line 20 ft / 50 ft work zones" },
  { key: "modelPieces", label: "3D model pieces" },
  { key: "dimensions", label: "Dimension labels" },
  { key: "northArrow", label: "North arrow" },
];

/** Print views intentionally retain their legacy content, independently of user preferences. */
export function viewOverlays(
  overlays?: LiftOverlays,
  staticMode = false
): LiftOverlays {
  return staticMode
    ? {
        ...DEFAULT_LIFT_OVERLAYS,
        capacityRings: false,
        criticalZone: false,
        powerLineWorkZones: false,
      }
    : (overlays ?? DEFAULT_LIFT_OVERLAYS);
}

/** Discrete chart bands, never interpolated. A row governs (previous radius, row radius].
 * The first row is rated ONLY at that radius, not the area inside the chart minimum.
 * Unrated bands are not represented as a safe/critical area. */
export function capacityBands(plan: LiftPlanData, lift?: Lift) {
  const boom = lift?.boomLength ?? plan.crane.boomLength;
  const total = lift ? totalLiftWeight(plan, lift) : null;
  return plan.crane.chart.radii.map((radius, i, radii) => {
    const capacity = chartCapacity(plan.crane.chart, boom, radius);
    const pct =
      total != null && capacity.grossLb != null
        ? (total / capacity.grossLb) * 100
        : null;
    return {
      radius,
      innerRadius: radii[Math.max(0, i - 1)],
      capacity,
      critical: pct != null && pct >= plan.criticalPct,
      pct,
    };
  });
}

/** Labels share a radial axis: retain at least 16 projected pixels between them.
 * This only chooses text; every discrete chart ring must still be drawn. */
export function capacityLabelRadii(
  bands: readonly { radius: number }[],
  scale: number
): Set<number> {
  const labels = new Set<number>();
  let previous = -Infinity;
  for (const { radius } of [...bands].sort((a, b) => a.radius - b.radius)) {
    const projected = radius * Math.abs(scale);
    if (projected - previous < 16) continue;
    labels.add(radius);
    previous = projected;
  }
  return labels;
}
