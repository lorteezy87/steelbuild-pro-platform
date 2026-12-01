/**
 * Money is kept inside the app: before an MCP result leaves, every field that holds a dollar figure, a pay or
 * bill rate, or a cost indicator is removed, at any depth. The app's own screens and the REST API are unchanged.
 *
 * Matching is by field name, so it covers every lookup without listing their shapes. Free text (log
 * descriptions, notes, document text) is passed through as written.
 */

/** Exact names that do not follow the patterns below. */
const EXACT = new Set([
  "invoiced",
  "unpriced",
  "margin",
  "profit",
  "revenue",
  "price",
  "money", // portfolio: change-order and backcharge dollar totals
]);

const PATTERNS: RegExp[] = [
  /^cost(?!Code)/i, // cost, costAmount, costRate, costHealth, costRag, costImpact, costUsd …
  /Cost(s)?$/, // actualCost, budgetCost, projectedCost, reportLineCost, projectCosts …
  /^budget/i, // budget, budgetCost, budgetVariance
  /^bill/i, // billAmount, billRate, billable, billed
  /Billed$/,
  /amounts?$/i, // amount, costAmount, approvedAmount, outstandingAmount, recoveredAmount
  /rates?$/i, // costRate, billRate, hourlyRate, dailyRate, standbyRate, laborRates …
  /(contract|earned|planned|scheduled)Value$/i,
  /retainage/i, // retainagePct, storedRetainagePct
  /[Pp]rice$/,
  /[Mm]argin$/,
  /[Ii]nvoice/,
  /^(co|bc)(Pending|Approved|Outstanding|Recovered)$/, // change-order / backcharge dollar totals
];

export function isMoneyKey(key: string): boolean {
  if (key.startsWith("cf_")) return false; // custom field columns: their names are the company's own labels
  return EXACT.has(key) || PATTERNS.some(p => p.test(key));
}

/** A copy of `value` with every money field removed. Dates and other non-plain objects are kept as they are. */
export function redactMoney(value: unknown, depth = 0): unknown {
  if (value == null || typeof value !== "object" || depth > 12) return value;
  if (Array.isArray(value)) return value.map(v => redactMoney(v, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isMoneyKey(k)) continue;
    out[k] = redactMoney(v, depth + 1);
  }
  return out;
}
