import { type SovSection } from "@shared/payApp";

/** Whole dollars, as on a pay application ("amounts are stated to the nearest dollar"). */
export const usd = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      });

export const pct = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value)
    ? "—"
    : `${Math.round(value * 100)}%`;

export const SECTION_LABEL: Record<SovSection, string> = {
  base: "Base contract",
  change_order: "Change orders",
};
