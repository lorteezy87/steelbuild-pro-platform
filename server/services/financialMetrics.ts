const round2 = (n: number) => Math.round(n * 100) / 100;
const quantity = (n: number) => Math.round(n * 1e9) / 1e9;

/** Recorded production only. The schema cannot distinguish an omitted weight from zero. */
export function postedProduction(
  rows: { tons: number; pieces: number }[],
  cost: number,
  laborHours: number
) {
  const knownTons = rows.reduce((sum, r) => sum + r.tons, 0);
  const missingWeightRows = rows.filter(
    r => r.pieces > 0 && r.tons <= 0
  ).length;
  const status = !rows.length
    ? "no_records"
    : missingWeightRows
      ? "incomplete_weight"
      : "recorded";
  const actualTons = status === "recorded" ? knownTons : null;
  return {
    knownTons: quantity(knownTons),
    actualTons: actualTons == null ? null : quantity(actualTons),
    missingWeightRows,
    recordedRows: rows.length,
    status,
    costPerTon:
      actualTons != null && actualTons > 0 ? round2(cost / actualTons) : null,
    laborHoursPerTon:
      actualTons != null && actualTons > 0
        ? round2(laborHours / actualTons)
        : null,
  };
}

/** A missing estimate never means actual costs are the final cost, even at 100% progress. */
export function financialForecast(
  projected: number | null,
  actual: number,
  contract: number
) {
  const projectedCost =
    projected != null && Number.isFinite(projected) ? round2(projected) : null;
  const projectedMargin =
    projectedCost == null ? null : round2(contract - projectedCost);
  return {
    projectedCost,
    projectedMargin,
    projectedMarginPct:
      projectedMargin != null && contract > 0
        ? round2((projectedMargin / contract) * 100)
        : null,
    // A negative value flags an estimate below costs already recorded; do not conceal it by clamping.
    remainingCost:
      projectedCost == null ? null : round2(projectedCost - actual),
  };
}
