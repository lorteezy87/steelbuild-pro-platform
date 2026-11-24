import type { Lift, LiftPlanData } from "@shared/lift";
import {
  chartCapacity,
  evaluatePlan,
  overallLevel,
  poseAt,
  totalLiftWeight,
} from "@shared/liftMath";

/** No alternative chart/safety math: presentation reads the same canonical functions as evaluation. */
export function liftReadout(
  plan: LiftPlanData,
  lift: Lift | undefined,
  t: number,
  result: ReturnType<typeof evaluatePlan>
) {
  const pose = lift ? poseAt(plan, lift, t) : null;
  const capacity =
    lift && pose
      ? chartCapacity(
          plan.crane.chart,
          lift.boomLength ?? plan.crane.boomLength,
          pose.radius
        )
      : null;
  const total = lift ? totalLiftWeight(plan, lift) : 0;
  const pct =
    capacity?.grossLb != null ? (total / capacity.grossLb) * 100 : null;
  const evaluation = result.lifts.find(r => r.liftId === lift?.id);
  const status =
    lift && evaluation
      ? overallLevel([...result.checks, ...evaluation.checks])
      : "fail";
  return { pose, capacity, total, pct, status };
}
