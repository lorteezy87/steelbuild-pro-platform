/** Pure construction math. All lengths are inches; areas are square inches.
 * Feet + inches requires the inches component <12 (consistent with stair notes).
 * Inches-only values can exceed 12. A leading sign applies to the entire length.
 * Expression literals without units are scalars, not implicit lengths. defaultUnit
 * is used by parseLengthInches for bare length inputs, including triangle fields.
 * Compact '-' in 6-3/8\" or 12'-6\" belongs to the length; spaced '-' and '-('
 * are subtraction. Use spaced operators to avoid ambiguous construction notation.
 */
export type LengthUnit = "in" | "ft" | "mm";
const DECIMAL = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const AMOUNT = String.raw`(?:\d+(?:-|\s+)\d+\/\d+|\d+\/\d+|${DECIMAL})`;
const FOOT = String.raw`(?:'|ft|feet|foot)`;
const INCH = String.raw`(?:"|inches|inch|in)`;
function amount(s: string): number | null {
  const mixed = /^(\d+)(?:-|\s+)(\d+)\/(\d+)$/.exec(s);
  const frac = /^(\d+)\/(\d+)$/.exec(s);
  if (mixed || frac) {
    const m = mixed || frac!;
    const numerator = Number(m[mixed ? 2 : 1]),
      denominator = Number(m[mixed ? 3 : 2]);
    if (
      !Number.isSafeInteger(numerator) ||
      !Number.isSafeInteger(denominator) ||
      !denominator ||
      (mixed && numerator >= denominator)
    )
      return null;
    const n = (mixed ? Number(m[1]) : 0) + numerator / denominator;
    return Number.isFinite(n) ? n : null;
  }
  if (!new RegExp(`^${DECIMAL}$`).test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export function parseLengthInches(
  input: string,
  defaultUnit: LengthUnit = "in"
): number | null {
  let s = input
    .trim()
    .toLowerCase()
    .replace(/[’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/−/g, "-");
  const sign = s.startsWith("-") ? -1 : 1;
  s = s.replace(/^[+-]\s*/, "");
  if (/\s-|-[ ]/.test(s)) return null; // A spaced minus is an operator, not a length separator.
  const feet = new RegExp(
    `^(${DECIMAL})\\s*${FOOT}(?:\\s*-?\\s*(${AMOUNT})\\s*${INCH}?)?$`
  ).exec(s);
  if (feet) {
    const inch = feet[2] ? amount(feet[2]) : 0;
    if (inch === null || inch >= 12) return null;
    const value = sign * (Number(feet[1]) * 12 + inch);
    return Number.isFinite(value) ? value : null;
  }
  const single = new RegExp(
    `^(${AMOUNT})\\s*(${INCH}|mm|m|millimeters|millimetres|meters|metres)?$`
  ).exec(s);
  if (!single) return null;
  const value = amount(single[1]);
  if (value === null) return null;
  const unit = single[2] || defaultUnit;
  const factor =
    unit === "ft"
      ? 12
      : /^(mm|millimeters|millimetres)$/.test(unit)
        ? 1 / 25.4
        : /^(m|meters|metres)$/.test(unit)
          ? 1000 / 25.4
          : 1;
  const result = sign * value * factor;
  return Number.isFinite(result) ? result : null;
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
export function formatFeetInches(
  inches: number,
  denominator = 16,
  opts: { inchesOnly?: boolean } = {}
): string {
  if (!Number.isFinite(inches)) return "—";
  if (
    !Number.isSafeInteger(denominator) ||
    denominator < 1 ||
    denominator > 1024
  )
    throw new RangeError("Denominator must be an integer from 1 to 1024");
  const ticks = Math.round(Math.abs(inches) * denominator);
  if (!Number.isSafeInteger(ticks)) return "—";
  if (!ticks) return '0"';
  const totalWhole = Math.floor(ticks / denominator);
  const foot = opts.inchesOnly ? 0 : Math.floor(totalWhole / 12);
  const whole = opts.inchesOnly ? totalWhole : totalWhole % 12;
  const numerator = ticks % denominator;
  const divisor = gcd(numerator, denominator);
  const fraction = numerator
    ? `${numerator / divisor}/${denominator / divisor}`
    : "";
  const part = `${whole || !fraction ? whole : ""}${whole && fraction ? "-" : ""}${fraction}"`;
  return `${inches < 0 ? "-" : ""}${foot ? `${foot}' ` : ""}${part}`;
}
export const inchesToFeet = (inches: number) => inches / 12;
export const feetToInches = (feet: number) => feet * 12;
export const inchesToMm = (inches: number) => inches * 25.4;
export const mmToInches = (mm: number) => mm / 25.4;
export const inchesToMeters = (inches: number) => inches * 0.0254;
export const metersToInches = (meters: number) => meters / 0.0254;
export type LengthValue = { kind: "length" | "area" | "scalar"; value: number };
export type ExpressionResult =
  | ({ ok: true } & LengthValue)
  | { ok: false; error: string };
type Token = LengthValue | string;
// Require a mark for inch-only literals; feet mark suffices for composite notation.
const literal = new RegExp(
  `^(?:${DECIMAL}\\s*${FOOT}(?:[ ]*(?:-(?=\\d))?(${AMOUNT})\\s*(?:${INCH})?)?|${AMOUNT}\\s*(?:${INCH}|mm|m))`,
  "i"
);
function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let s = expr
    .replace(/[’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/−/g, "-")
    .trim();
  if (!s || s.length > 2000)
    throw new Error("Enter an expression (maximum 2,000 characters)");
  while (s.length) {
    s = s.trimStart();
    if (!s) break;
    const m = literal.exec(s);
    if (m) {
      const n = parseLengthInches(m[0]);
      if (n === null) throw new Error(`Invalid length: ${m[0]}`);
      tokens.push({ kind: "length", value: n });
      s = s.slice(m[0].length);
      continue;
    }
    const n = new RegExp(`^${DECIMAL}`).exec(s);
    if (n) {
      if (!Number.isFinite(Number(n[0])))
        throw new Error("Number is outside the supported numeric range");
      tokens.push({ kind: "scalar", value: Number(n[0]) });
      s = s.slice(n[0].length);
      continue;
    }
    if (/^[+\-*/×÷xX()]/.test(s)) {
      tokens.push(s[0].replace(/[×xX]/, "*").replace("÷", "/"));
      s = s.slice(1);
      continue;
    }
    throw new Error(`Unexpected input near “${s.slice(0, 20)}”`);
  }
  return tokens;
}
function operate(a: LengthValue, op: string, b: LengthValue): LengthValue {
  let kind: LengthValue["kind"];
  if (op === "+" || op === "-") {
    if (a.kind !== b.kind)
      throw new Error(
        `Can't ${op === "+" ? "add" : "subtract"} ${a.kind === "scalar" ? "a plain number" : a.kind === "area" ? "an area" : "a length"} and ${b.kind === "scalar" ? "a plain number" : b.kind === "area" ? "an area" : "a length"}`
      );
    kind = a.kind;
  } else if (op === "*") {
    if (a.kind === "scalar") kind = b.kind;
    else if (b.kind === "scalar") kind = a.kind;
    else if (a.kind === "length" && b.kind === "length") kind = "area";
    else
      throw new Error(
        "Can't multiply these units (only length × length or × a plain number)"
      );
  } else {
    if (b.value === 0) throw new Error("Can't divide by zero");
    if (b.kind === "scalar") kind = a.kind;
    else if (a.kind === "length" && b.kind === "length") kind = "scalar";
    else if (a.kind === "area" && b.kind === "length") kind = "length";
    else throw new Error("Can't divide these units");
  }
  const value =
    op === "+"
      ? a.value + b.value
      : op === "-"
        ? a.value - b.value
        : op === "*"
          ? a.value * b.value
          : a.value / b.value;
  if (!Number.isFinite(value))
    throw new Error("Result is outside the supported numeric range");
  return { kind, value };
}
export function evaluateLengthExpression(
  expr: string,
  defaultUnit: LengthUnit = "in"
): ExpressionResult {
  void defaultUnit; // Plain numbers deliberately stay scalars, independent of length preference.
  try {
    const tokens = tokenize(expr);
    let pos = 0;
    function primary(): LengthValue {
      const t = tokens[pos++];
      if (t === "-" || t === "+") {
        const n = primary();
        return { ...n, value: t === "-" ? -n.value : n.value };
      }
      if (t === "(") {
        const n = sum();
        if (tokens[pos++] !== ")")
          throw new Error("Missing closing parenthesis");
        return n;
      }
      if (typeof t === "object") return t;
      throw new Error("Expected a length, plain number, or parenthesis");
    }
    function product(): LengthValue {
      let n = primary();
      while (tokens[pos] === "*" || tokens[pos] === "/") {
        const op = tokens[pos++] as string;
        n = operate(n, op, primary());
      }
      return n;
    }
    function sum(): LengthValue {
      let n = product();
      while (tokens[pos] === "+" || tokens[pos] === "-") {
        const op = tokens[pos++] as string;
        n = operate(n, op, product());
      }
      return n;
    }
    const n = sum();
    if (pos !== tokens.length)
      throw new Error("Missing operator between values");
    return { ok: true, ...n };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Invalid expression",
    };
  }
}
export type TriangleInput = {
  rise?: number | null;
  run?: number | null;
  diagonal?: number | null;
  angle?: number | null;
};
export type TriangleResult =
  | {
      ok: true;
      rise: number;
      run: number;
      diagonal: number;
      angle: number;
      pitchIn12: number;
      pitch: string;
      slopePct: number;
    }
  | { ok: false; error: string };
/** Angle is measured above the horizontal run. Strictly non-degenerate triangles. */
export function solveRightTriangle(input: TriangleInput): TriangleResult {
  const entries = Object.entries(input).filter(([, v]) => v != null) as [
    keyof TriangleInput,
    number,
  ][];
  if (entries.length < 2)
    return {
      ok: false,
      error: "Enter any two of rise, run, diagonal, and angle",
    };
  for (const [k, v] of entries)
    if (!Number.isFinite(v) || v <= 0 || (k === "angle" && v >= 90))
      return {
        ok: false,
        error:
          k === "angle"
            ? "Angle must be greater than 0° and less than 90°"
            : "Lengths must be positive and finite",
      };
  let { rise: r, run: u, diagonal: d, angle: a } = input;
  if (r != null && u != null) {
    d = Math.hypot(r, u);
    a = (Math.atan2(r, u) * 180) / Math.PI;
  } else if (d != null && (r != null || u != null)) {
    const leg = r ?? u!;
    if (d <= leg)
      return { ok: false, error: "Diagonal must be greater than either leg" };
    const other = d * Math.sqrt((1 - leg / d) * (1 + leg / d));
    if (r != null) u = other;
    else r = other;
    a = (Math.atan2(r!, u!) * 180) / Math.PI;
  } else if (a != null) {
    const rad = (a * Math.PI) / 180;
    if (r != null) u = r / Math.tan(rad);
    else if (u != null) r = u * Math.tan(rad);
    else if (d != null) {
      r = d * Math.sin(rad);
      u = d * Math.cos(rad);
    }
    d = Math.hypot(r!, u!);
  }
  if (
    r == null ||
    u == null ||
    d == null ||
    a == null ||
    r <= 0 ||
    u <= 0 ||
    d <= 0 ||
    a <= 0 ||
    a >= 90 ||
    ![r, u, d, a, (r / u) * 100].every(Number.isFinite)
  )
    return {
      ok: false,
      error: "Triangle is outside the supported numeric range",
    };
  const solved = { rise: r, run: u, diagonal: d, angle: a };
  if (entries.some(([k, v]) => Math.abs(solved[k] - v) > 1e-7 * Math.max(1, v)))
    return {
      ok: false,
      error:
        "The supplied dimensions do not describe the same right triangle; use two inputs",
    };
  const pitchIn12 = (r / u) * 12;
  return {
    ok: true,
    ...solved,
    pitchIn12,
    pitch: `${Number(pitchIn12.toFixed(4))} in 12`,
    slopePct: (r / u) * 100,
  };
}
