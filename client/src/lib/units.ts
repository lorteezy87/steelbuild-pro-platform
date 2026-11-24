import { getPrefs } from "./prefs";
import { formatLength, weightFromTons } from "@shared/units";
export * from "@shared/units";
/** Display-only conversions. Inputs and CSV exports must keep stored US tons/feet. */
export const displayLength = (feet: number) =>
  formatLength(feet, getPrefs().formats.length);
export const displayWeight = (tons: number) =>
  weightFromTons(tons, getPrefs().formats.weight);
