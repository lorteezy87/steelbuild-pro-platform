/**
 * Equipment pricing. Two families:
 *  - Usage (from daily reports): "hour" = operating × hourly + standby × standby; "day_used" = day rate for each
 *    report day the unit logged any hours.
 *  - Rental (from on-rent bookings, charged whether used or not): "day", "week", "month" (28-day billing cycle),
 *    or "best" = the cheapest mix of the day / week / month rates, as rental houses bill.
 * A partial week or month on a "week" / "month" basis is charged as a full cycle once it starts.
 */
export const CHARGE_BASES = {
  hour: "Per hour used (daily-report hours)",
  day_used: "Per day used (daily-report days)",
  day: "Per day on rent",
  week: "Per week on rent",
  month: "Per month on rent (28 days)",
  best: "Best rate: cheapest mix of day / week / month",
} as const;
export type ChargeBasis = keyof typeof CHARGE_BASES;
export const CHARGE_BASIS_KEYS = Object.keys(CHARGE_BASES) as [
  ChargeBasis,
  ...ChargeBasis[],
];
export const RENTAL_BASES: readonly ChargeBasis[] = [
  "day",
  "week",
  "month",
  "best",
];
export const isRentalBasis = (b: string | null | undefined) =>
  RENTAL_BASES.includes(b as ChargeBasis);
export const MONTH_DAYS = 28;
/** Bookings that put a unit on rent. "planned" and "cancelled" never accrue. */
export const ON_RENT_STATUSES = ["confirmed", "onsite", "released"] as const;

export type EquipmentRates = {
  chargeBasis: string;
  hourlyRate: number;
  standbyRate: number;
  dailyRate: number;
  weeklyRate: number;
  monthlyRate: number;
  quantity: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const qty = (r: EquipmentRates) =>
  Number.isFinite(r.quantity) && r.quantity > 0 ? r.quantity : 1;

/** Cost of one daily-report line. Rental bases return 0: they are charged from bookings, not report hours. */
export function reportLineCost(
  r: EquipmentRates,
  operatingHours: number,
  standbyHours: number
): number {
  if (r.chargeBasis === "day_used")
    return operatingHours + standbyHours > 0 ? round2(r.dailyRate * qty(r)) : 0;
  if (isRentalBasis(r.chargeBasis)) return 0;
  return round2(operatingHours * r.hourlyRate + standbyHours * r.standbyRate);
}

const dayNo = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
/**
 * Billable rental days, as rental houses count 24-hour periods: start → return date, return day not charged,
 * minimum 1 (out and back the same day is one day). 11/05 → 12/03 = 28 days = one 4-week month.
 * With `asOf` before the return date, counts the days started so far (start through asOf), never more than the term.
 * 0 when the dates are invalid, the return is before the start, or asOf is before the start.
 */
export function rentalDays(start: string, end: string, asOf?: string): number {
  const a = dayNo(start),
    b = dayNo(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  const term = Math.max(1, Math.round(b - a));
  if (asOf === undefined) return term;
  const t = dayNo(asOf);
  if (!Number.isFinite(t) || t < a) return 0;
  return Math.min(term, Math.round(t - a) + 1);
}

export type RentalCharge =
  | { cost: number; breakdown: string }
  | { cost: null; reason: string };

/** Rental charge for `days` on rent. Null with a reason when the basis needs a rate that is not set. */
export function rentalCharge(r: EquipmentRates, days: number): RentalCharge {
  if (days <= 0) return { cost: 0, breakdown: "0 days" };
  const n = qty(r);
  const unit = (label: string, count: number) =>
    `${count} ${label}${count === 1 ? "" : "s"}`;
  const units = n > 1 ? ` × ${n} units` : "";
  const need = (rate: number, name: string): RentalCharge | null =>
    rate > 0 ? null : { cost: null, reason: `no ${name} rate set` };
  switch (r.chargeBasis) {
    case "day":
      return (
        need(r.dailyRate, "daily") ?? {
          cost: round2(days * r.dailyRate * n),
          breakdown: `${unit("day", days)}${units}`,
        }
      );
    case "week": {
      const w = Math.ceil(days / 7);
      return (
        need(r.weeklyRate, "weekly") ?? {
          cost: round2(w * r.weeklyRate * n),
          breakdown: `${unit("week", w)}${units}`,
        }
      );
    }
    case "month": {
      const m = Math.ceil(days / MONTH_DAYS);
      return (
        need(r.monthlyRate, "monthly") ?? {
          cost: round2(m * r.monthlyRate * n),
          breakdown: `${unit("month", m)}${units}`,
        }
      );
    }
    case "best": {
      const D = r.dailyRate > 0 ? r.dailyRate : Infinity;
      const W = r.weeklyRate > 0 ? r.weeklyRate : Infinity;
      const M = r.monthlyRate > 0 ? r.monthlyRate : Infinity;
      if (![D, W, M].some(Number.isFinite))
        return { cost: null, reason: "no day, week or month rate set" };
      let best = { cost: Infinity, m: 0, w: 0, d: 0 };
      for (let m = 0; m <= Math.ceil(days / MONTH_DAYS); m++) {
        const rest = Math.max(0, days - m * MONTH_DAYS);
        for (let w = 0; w <= Math.ceil(rest / 7); w++) {
          const d = Math.max(0, rest - w * 7);
          const cost = (m ? m * M : 0) + (w ? w * W : 0) + (d ? d * D : 0);
          if (cost < best.cost) best = { cost, m, w, d };
        }
      }
      if (!Number.isFinite(best.cost))
        return { cost: null, reason: "rates set cannot cover this period" };
      const parts = [
        best.m && unit("month", best.m),
        best.w && unit("week", best.w),
        best.d && unit("day", best.d),
      ].filter(Boolean);
      return {
        cost: round2(best.cost * n),
        breakdown: `${parts.join(" + ")}${units}`,
      };
    }
    default:
      return { cost: 0, breakdown: "usage-priced" };
  }
}
