/**
 * One rate rule for posting labor and for every report that prices it:
 *   1. the person's own rate, 2. the craft on the daily-report crew line, 3. the role on the person's profile.
 * A cost of 0 means "no rate found" (source "none") and must never post silently.
 */
export type RateRow =
  | { costRate: number | null; billRate: number | null }
  | null
  | undefined;
export type RateSource = "person" | "crew_role" | "profile_role" | "none";
export type ResolvedRate = {
  cost: number;
  bill: number;
  costSource: RateSource;
};

export function resolveRate(
  person: RateRow,
  crewRole?: RateRow,
  profileRole?: RateRow
): ResolvedRate {
  const pick = (k: "costRate" | "billRate") => {
    for (const [row, source] of [
      [person, "person"],
      [crewRole, "crew_role"],
      [profileRole, "profile_role"],
    ] as const) {
      const v = row?.[k];
      if (v != null && Number.isFinite(v) && v > 0) return { v, source };
    }
    return { v: 0, source: "none" as const };
  };
  const cost = pick("costRate"),
    bill = pick("billRate");
  return { cost: cost.v, bill: bill.v, costSource: cost.source };
}
