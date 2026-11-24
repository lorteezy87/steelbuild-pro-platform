import { parseLengthInches } from "./feetInches";
import { PIPE_SIZES } from "./steelShapes";
export type ShapeWeight = {
  plf: number;
  kind: string;
  basis: "designation" | "formula" | "table";
  note?: string;
};
const dimension = (s: string) =>
  /^[\d.\s/\-]+$/.test(s) ? parseLengthInches(s) : null;
/** Same 3.4 lb/ft per in² density and nominal-name logic as model/domain.MD.
 * Rectangular HSS improves MD's sharp-corner approximation: outside R=2t,
 * inside R=t. A = HB − (H−2t)(B−2t) − (4−π)((2t)²−t²)
 * = 2t(H+B−2t) − 3(4−π)t². Use NOMINAL t for weight, NOT .93t
 * design thickness. Benchmarks: AISC15 nominal 19.02,12.21,27.48,6.87;
 * https://www.engineeringtoolbox.com/square-hollow-structural-sections-hss-d_1478.html
 * These are estimates; they are not section-property or certified shipping tables.
 */
export function weightPerFoot(designation: string): ShapeWeight | null {
  // Retain mixed-fraction spaces until dimensions have been parsed.
  const s = designation
    .trim()
    .toUpperCase()
    .replace(/×/g, "X")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s*X\s*/g, "X");
  const compact = s.replace(/\s+/g, "");
  let m = /^(W|S|M|HP|C|MC|WT|MT|ST)(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)$/.exec(
    compact
  );
  if (m)
    return +m[2] > 0 &&
      +m[3] > 0 &&
      Number.isFinite(+m[2]) &&
      Number.isFinite(+m[3])
      ? { plf: +m[3], kind: m[1], basis: "designation" }
      : null;
  m = /^PIPE\s*(.*?)\s*(STD|XXS|XS)$/.exec(s);
  if (m) {
    const nps = dimension(m[1].trim());
    const row = PIPE_SIZES.find(p => p.nps === nps);
    const t = row?.[m[2] as "STD" | "XS" | "XXS"];
    return row && t
      ? {
          plf: 10.69 * (row.od - t) * t,
          kind: "Pipe",
          basis: "table",
          note: `ASME B36.10 NPS ${row.nps}; OD ${row.od} in, wall ${t} in. Weight = 10.69(OD − t)t.`,
        }
      : null;
  }
  m = /^(HSS|L|PL|FB|BAR|RB|ROD|SQ)\s*(.+)$/.exec(s);
  if (!m) return null;
  const prefix = m[1],
    parts = m[2].split("X").map(x => dimension(x.trim()));
  if (parts.some(n => n == null || !Number.isFinite(n) || n <= 0)) return null;
  const [a, b, t] = parts as number[];
  let plf: number, kind: string, note: string;
  if (prefix === "HSS" && parts.length === 3) {
    if (4 * t > Math.min(a, b)) return null; // Rounded outside corners must fit.
    plf = 3.4 * (2 * t * (a + b - 2 * t) - 3 * (4 - Math.PI) * t * t);
    kind = "HSS rectangular";
    note =
      "Nominal-wall formula; outside corner radius 2t, inside radius t. Not design wall thickness.";
  } else if (prefix === "HSS" && parts.length === 2) {
    if (2 * b >= a) return null;
    plf = 10.69 * (a - b) * b;
    kind = "HSS round";
    note = "Nominal OD and wall; 10.69(OD − t)t.";
  } else if (prefix === "L" && parts.length === 3) {
    if (t >= Math.min(a, b)) return null;
    plf = t * (a + b - t) * 3.4;
    kind = "Angle";
    note = "Area t(a + b − t); fillets ignored.";
  } else if (["PL", "FB", "BAR"].includes(prefix) && parts.length === 2) {
    plf = a * b * 3.4;
    kind = prefix === "PL" ? "Plate" : "Flat bar";
    note = "Thickness × width × 3.4; dimensions in inches.";
  } else if (["RB", "ROD", "SQ"].includes(prefix) && parts.length === 1) {
    plf = (prefix === "SQ" ? 3.4 : 2.67) * a * a;
    kind = prefix === "SQ" ? "Square bar" : "Round bar";
    note =
      prefix === "SQ"
        ? "3.4d²; size in inches."
        : "2.67d²; diameter in inches.";
  } else return null;
  return Number.isFinite(plf) && plf > 0
    ? { plf, kind, basis: "formula", note }
    : null;
}
/** Nominal plate weight in lb per square foot; thickness in inches. */
export function plateWeightPsf(thicknessInches: number): number | null {
  const psf = 40.8 * thicknessInches;
  return Number.isFinite(psf) && thicknessInches > 0 ? psf : null;
}
export type WeightItem = {
  qty: number;
  designation: string;
  lengthInches: number;
  plfOverride?: number | null;
};
export type WeightRow = WeightItem & {
  plf: number | null;
  eachLb: number | null;
  totalLb: number | null;
  unknown: boolean;
  error?: string;
  shape: ShapeWeight | null;
};
export type WeightListResult = {
  rows: WeightRow[];
  subtotalLb: number;
  allowanceLb: number;
  totalLb: number;
  tons: number;
  unknownCount: number;
  valid: boolean;
  errors: string[];
};
/** Invalid rows excluded, unknown rows flagged. valid=false prohibits load handoff;
 * subtotal is only the KNOWN, valid rows. No silently zero-weight unknown steel.
 */
export function computeWeightList(
  items: readonly WeightItem[],
  allowancePct = 0
): WeightListResult {
  const errors: string[] = [];
  const allowanceValid =
    Number.isFinite(allowancePct) && allowancePct >= 0 && allowancePct <= 25;
  if (!allowanceValid)
    errors.push("Connection allowance must be between 0 and 25%");
  const rows = items.map((item, index): WeightRow => {
    const shape = weightPerFoot(item.designation);
    const plf = item.plfOverride ?? shape?.plf ?? null;
    let error: string | undefined;
    if (!Number.isSafeInteger(item.qty) || item.qty < 0)
      error = "Quantity must be a nonnegative integer";
    else if (!Number.isFinite(item.lengthInches) || item.lengthInches < 0)
      error = "Length must be nonnegative and finite";
    else if (plf !== null && (!Number.isFinite(plf) || plf < 0))
      error = "lb/ft override must be nonnegative and finite";
    const unknown = plf === null;
    const each = plf === null || error ? null : (plf * item.lengthInches) / 12;
    const total = each === null ? null : each * item.qty;
    if (
      (each !== null && !Number.isFinite(each)) ||
      (total !== null && !Number.isFinite(total))
    )
      error = "Weight is outside the supported numeric range";
    if (error) errors.push(`Row ${index + 1}: ${error}`);
    return {
      ...item,
      shape,
      plf,
      unknown,
      error,
      eachLb: error ? null : each,
      totalLb: error ? null : total,
    };
  });
  const subtotalLb = rows.reduce((sum, r) => sum + (r.totalLb ?? 0), 0);
  const allowanceLb = allowanceValid ? (subtotalLb * allowancePct) / 100 : 0;
  const totalLb = subtotalLb + allowanceLb;
  if (![subtotalLb, allowanceLb, totalLb].every(Number.isFinite))
    errors.push("Total is outside the supported numeric range");
  const unknownCount = rows.filter(r => r.unknown).length;
  return {
    rows,
    subtotalLb,
    allowanceLb,
    totalLb,
    tons: totalLb / 2000,
    unknownCount,
    valid: errors.length === 0 && unknownCount === 0,
    errors,
  };
}
