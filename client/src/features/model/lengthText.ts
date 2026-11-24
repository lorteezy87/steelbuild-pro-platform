import { fmtLength } from "@/lib/format";

/**
 * Display-only piece/column length in the user's length unit (Settings → Formats).
 * Unknown, zero or negative lengths keep the model's historical "—".
 * Do not use for inputs, calibration values or the fabricator-facing PDF lift list.
 */
export const lenText = (feet: number | null | undefined): string =>
  feet != null && feet > 0 ? fmtLength(feet) : "—";
