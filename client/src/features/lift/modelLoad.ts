import { hasLiftModelPosition, type LiftModelPiece } from "./modelPieces";
import {
  defaultLift,
  type Lift,
  type LiftPiece,
  type LiftPlanData,
} from "@shared/lift";
export function liftFromPieces(
  plan: LiftPlanData,
  pieces: LiftModelPiece[],
  keys: string[],
  name = "Model assembly",
  /** Pieces already on the lift: their verified weights are kept when the selection changes. */
  previous: readonly LiftPiece[] = []
): Lift {
  const wanted = new Set(
    keys.map(k =>
      k.startsWith("framing:") ||
      k.startsWith("manual:") ||
      k.startsWith("cami:") ||
      k.startsWith("ifc:")
        ? k
        : `framing:${k}`
    )
  );
  const chosen = pieces.filter(p => wanted.has(p.key)),
    l = defaultLift(name);
  l.loadSource = "model";
  l.pieces = [...wanted].map(key => {
    const p = chosen.find(p => p.key === key);
    return {
      key,
      label: p
        ? [p.mark, p.size, p.sheet].filter(Boolean).join(" · ") || key
        : `${key} (missing from current model)`,
      // Model weights are estimates from drawing reads / stair layouts: never pre-filled as verified.
      lb: previous.find(q => q.key === key)?.lb ?? null,
      estimateLb: p?.lb ?? null,
    };
  });
  l.loadLb = l.pieces.reduce((n, p) => n + (p.lb ?? 0), 0);
  const positioned = chosen.filter(hasLiftModelPosition);
  if (positioned.length) {
    const points = positioned.flatMap(p => [p.p0, p.p1]);
    l.set = {
      x: points.reduce((n, p) => n + p[0], 0) / points.length,
      y: points.reduce((n, p) => n + p[1], 0) / points.length,
    };
    l.setElevation = Math.min(
      ...positioned.map(p => Math.min(p.z, p.endZ ?? p.z) - p.shape.d / 12)
    );
    l.loadHeight =
      Math.max(...positioned.map(p => Math.max(p.z, p.endZ ?? p.z))) -
      l.setElevation;
  }
  l.pick = { x: plan.crane.position.x - 25, y: plan.crane.position.y + 20 };
  return l;
}
