/** Display only: persisted weights remain US short tons; lengths remain feet. */
export type WeightUnit = "tons" | "lbs" | "tonnes";
export type LengthUnit = "ftin" | "ft" | "mm";
export const POUNDS_PER_TON = 2000;
export const TONNES_PER_TON = 0.90718474;
export const MM_PER_FOOT = 304.8;
export function weightFromTons(tons: number, unit: WeightUnit): number {
  return (
    tons *
    (unit === "lbs" ? POUNDS_PER_TON : unit === "tonnes" ? TONNES_PER_TON : 1)
  );
}
export function weightToTons(value: number, unit: WeightUnit): number {
  return (
    value /
    (unit === "lbs" ? POUNDS_PER_TON : unit === "tonnes" ? TONNES_PER_TON : 1)
  );
}
export function lengthFromFeet(feet: number, unit: LengthUnit): number {
  return unit === "mm" ? feet * MM_PER_FOOT : feet;
}
export function lengthToFeet(value: number, unit: LengthUnit): number {
  return unit === "mm" ? value / MM_PER_FOOT : value;
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** Round once to sixteenths before splitting, so 11 63/64 inches carries into feet. */
export function feetAndInches(feet: number): string {
  if (!Number.isFinite(feet)) return "—";
  const ticks = Math.round(Math.abs(feet) * 192);
  const wholeFeet = Math.floor(ticks / 192),
    inches = Math.floor((ticks % 192) / 16),
    fraction = ticks % 16;
  const divisor = fraction ? gcd(fraction, 16) : 1;
  return `${feet < 0 && ticks ? "-" : ""}${wholeFeet}'-${inches}${fraction ? ` ${fraction / divisor}/${16 / divisor}` : ""}\"`;
}
export function formatLength(feet: number, unit: LengthUnit): string {
  if (!Number.isFinite(feet)) return "—";
  if (unit === "ftin") return feetAndInches(feet);
  const value = lengthFromFeet(feet, unit);
  return `${value.toLocaleString("en-US", { maximumFractionDigits: unit === "mm" ? 0 : 2 })}${unit === "mm" ? " mm" : "'"}`;
}
