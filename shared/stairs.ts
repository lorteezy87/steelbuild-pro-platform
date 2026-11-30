import { z } from "zod";

const dimension = (min: number, max: number) =>
  z.number().finite().min(min).max(max);
export const stairFlightSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().max(100),
  sheetId: z.number().int().positive().nullable(),
  rev: z.number().int().min(0).nullable(),
  page: z.number().int().min(1).max(500),
  source: z.string().max(1000),
  x: dimension(-10000, 10000),
  y: dimension(-10000, 10000),
  heading: dimension(-360, 360),
  run: dimension(0.5, 100).nullable(),
  width: dimension(1, 30).nullable(),
  bottom: dimension(-2000, 2000).nullable(),
  top: dimension(-2000, 2000).nullable(),
  risers: z.number().int().min(2).max(120).nullable(),
  landingDepth: dimension(0, 30),
  landingWidth: dimension(0, 60),
  landingOffset: dimension(-30, 30),
  stringerDepth: dimension(2, 36),
  stringerWidth: dimension(0.5, 12),
  wall: dimension(0.0625, 2),
  railHeight: dimension(0, 6),
  rails: z.boolean(),
  confirmed: z.boolean(),
  measuredRise: dimension(0.01, 200).nullish(),
  measuredTread: dimension(0.01, 60).nullish(),
  measuredRisers: z.number().int().min(2).max(120).nullish(),
  treadThickness: dimension(0.1, 12).optional(),
  landingThickness: dimension(0.1, 24).optional(),
  /** Stringer piece mark as printed on the plan (ST3017). Optional: older flights carry it in the name. */
  mark: z.string().max(40).optional(),
  /** What the stringer is made of. Absent = HSS tube, which is what every flight was before this field existed. */
  stringerShape: z.enum(["hss", "channel", "plate"]).optional(),
});
export const stairFlightsSchema = z
  .array(stairFlightSchema)
  .max(60)
  .refine(
    flights => new Set(flights.map(f => f.id)).size === flights.length,
    "Flight IDs must be unique"
  );
export type StairFlight = z.infer<typeof stairFlightSchema>;
export function newFlight(): StairFlight {
  return {
    id: crypto.randomUUID(),
    name: "New flight",
    sheetId: null,
    rev: null,
    page: 1,
    source: "",
    x: 0,
    y: 0,
    heading: 0,
    run: null,
    width: null,
    bottom: null,
    top: null,
    risers: null,
    landingDepth: 0,
    landingWidth: 0,
    landingOffset: 0,
    stringerDepth: 12,
    stringerWidth: 2,
    wall: 0.3125,
    railHeight: 3.5,
    rails: true,
    confirmed: false,
  };
}
export function flightErrors(f: StairFlight): string[] {
  const parsed = stairFlightSchema.safeParse(f);
  if (!parsed.success)
    return parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`);
  const errors: string[] = [];
  if (f.run == null) errors.push("Set horizontal run");
  if (f.width == null) errors.push("Set clear flight width");
  if (f.bottom == null || f.top == null)
    errors.push("Set both landing elevations");
  if (f.bottom != null && f.top != null && f.top <= f.bottom)
    errors.push("Top elevation must be above bottom");
  if (f.risers == null) errors.push("Set riser count");
  if (f.wall * 2 >= Math.min(f.stringerDepth, f.stringerWidth))
    errors.push("Stringer wall must fit inside section");
  return errors;
}

/** Normalize CAD stacked fractions (5 8 /) as well as ordinary and Unicode fractions. */
export function normalizeStairText(text: string): string {
  const fractions: Record<string, string> = {
    "¼": "1/4",
    "½": "1/2",
    "¾": "3/4",
    "⅛": "1/8",
    "⅜": "3/8",
    "⅝": "5/8",
    "⅞": "7/8",
  };
  return text
    .replace(/[¼½¾⅛⅜⅝⅞]/g, c => ` ${fractions[c]}`)
    .replace(/[’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[−–]/g, "-")
    .replace(/(\d+)\s+(\d+)\s*\/(?!\s*\d+\b)/g, "$1/$2")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ")
    .trim();
}
// Require an explicit feet mark; do not consume unrelated following whole-number dimensions.
const feetPattern = String.raw`[+-]?\s*\d{1,4}\s*'\s*-?\s*\d{1,2}(?:\s+\d{1,2}/\d{1,2})?(?:\s*["']{1,2})?`;
function feetValue(text: string): number | null {
  const m =
    /^([+-]?)\s*(\d+)\s*'\s*-?\s*(\d+)(?:\s+(\d+)\/(\d+))?(?:\s*["']{1,2})?$/.exec(
      text.trim()
    );
  if (!m || Number(m[3]) >= 12 || (m[4] && (+m[5] === 0 || +m[4] >= +m[5])))
    return null;
  return (
    (m[1] === "-" ? -1 : 1) *
    (+m[2] + (+m[3] + (m[4] ? +m[4] / +m[5] : 0)) / 12)
  );
}
/** Only explicit notes are evidence. Sheet-wide notes are never assigned to a flight automatically. */
export function stairEvidence(parts: string[]) {
  // A CAD slash may be emitted AFTER its numerator and denominator. Repair
  // those item boundaries before flattening, even when another number follows.
  const tokens: string[] = [];
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    if (
      part === "/" &&
      /^\d+$/.test(tokens.at(-1) || "") &&
      /^\d+$/.test(tokens.at(-2) || "")
    ) {
      const denominator = tokens.pop()!,
        numerator = tokens.pop()!;
      tokens.push(`${numerator}/${denominator}`);
    } else tokens.push(part);
  }
  const text = normalizeStairText(tokens.join(" "));
  const matches = (pattern: string) => [
    ...new Set(
      [...text.matchAll(new RegExp(pattern, "gi"))].map(m => m[0].trim())
    ),
  ];
  const elevations = matches(
    String.raw`\bEL\.?\s*(?:${feetPattern}|[+-]?0\b(?!\s*'))`
  );
  const runs = matches(
    String.raw`\b\d{1,3}\s*(?:T|(?:EQ\.?\s*)?TREADS?)\s*@\s*[^=@]{1,40}=\s*${feetPattern}`
  );
  const rises = matches(
    String.raw`\b\d{1,3}\s*(?:R|(?:EQ\.?\s*)?RISERS?)\s*@\s*[^=@]{1,65}=\s*${feetPattern}`
  );
  const risers = [
    ...text.matchAll(/\b(\d{1,3})\s*(?:R|(?:EQ\.?\s*)?RISERS?)\s*@/gi),
  ].map(m => Number(m[1]));
  return {
    elevations,
    runs,
    rises,
    risers: [...new Set(risers)].sort((a, b) => a - b),
    text,
    hasText: parts.some(s => s.trim()),
    hold: /\bON\s+HOLD\b/i.test(text),
  };
}

export function elevationFromNote(note: string): number | null {
  const s = normalizeStairText(note);
  const m = new RegExp(String.raw`\bEL\.?\s*(${feetPattern})`, "i").exec(s);
  if (m) return feetValue(m[1]);
  return /\bEL\.?\s*[+]?0\s*$/i.test(s) ? 0 : null;
}
export function runFromNote(
  note: string
): { run: number; risers: number } | null {
  const s = normalizeStairText(note);
  const m = /^(\d+)\s*(?:T|(?:EQ\.?\s*)?TREADS?)\s*@\s*(.*?)\s*=\s*(.*)$/i.exec(
    s
  );
  if (!m || +m[1] < 1 || +m[1] >= 120) return null;
  const run = feetValue(m[3]);
  // Drawings use both 11 and 0-11" for inch spacing.
  const spacing =
    /^(?:0\s*'?\s*-\s*)?(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?\s*["']{0,2}$/.exec(
      m[2]
    );
  if (
    run == null ||
    run <= 0 ||
    !spacing ||
    (spacing[2] && (+spacing[3] === 0 || +spacing[2] >= +spacing[3]))
  )
    return null;
  const tread = +spacing[1] + (spacing[2] ? +spacing[2] / +spacing[3] : 0);
  if (Math.abs(run * 12 - +m[1] * tread) > 1 / 16 + 1e-8) return null;
  return { run, risers: +m[1] + 1 };
}

export function riseFromNote(
  note: string
): { rise: number; risers: number } | null {
  const m = /^(\d+)\s*(?:R|(?:EQ\.?\s*)?RISERS?)\s*@[^=]+=\s*(.*)$/i.exec(
    normalizeStairText(note)
  );
  if (!m || +m[1] < 2 || +m[1] > 120) return null;
  const rise = feetValue(m[2]);
  return rise != null && rise > 0 && rise <= 200
    ? { rise, risers: +m[1] }
    : null;
}

/** Evidence conflicts prevent review confirmation, but remain visible for correction. */
export function flightWarnings(f: StairFlight): string[] {
  const warnings: string[] = [];
  const tolerance = 1 / 16 / 12 + 1e-8;
  if (
    f.measuredRise != null &&
    f.top != null &&
    f.bottom != null &&
    Math.abs(f.top - f.bottom - f.measuredRise) > tolerance
  )
    warnings.push(
      "Landing elevations disagree with the selected total-rise note."
    );
  if (
    f.measuredRisers != null &&
    f.risers != null &&
    f.risers !== f.measuredRisers
  )
    warnings.push("Riser count disagrees with the selected rise note.");
  if (
    f.measuredTread != null &&
    f.run != null &&
    f.risers != null &&
    Math.abs(f.run - ((f.risers - 1) * f.measuredTread) / 12) > tolerance
  )
    warnings.push(
      "Run and riser count disagree with the selected tread spacing."
    );
  return warnings;
}

export type PlanPoint = [number, number];
export type PlanCalibration = {
  a: PlanPoint;
  b: PlanPoint;
  length: number;
  x: number;
  y: number;
  heading: number;
};
/** Points must use unscaled image coordinates, with screen Y down. Reference heading is in model XY. */
export function tracePlanFlight(
  c: PlanCalibration,
  a: PlanPoint,
  b: PlanPoint
) {
  if (
    ![...c.a, ...c.b, c.length, c.x, c.y, c.heading, ...a, ...b].every(
      Number.isFinite
    ) ||
    c.length <= 0
  )
    return null;
  const dx = c.b[0] - c.a[0],
    dy = c.a[1] - c.b[1],
    pixels = Math.hypot(dx, dy);
  if (pixels < 1 || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) return null;
  const scale = c.length / pixels,
    angle = (c.heading * Math.PI) / 180 - Math.atan2(dy, dx);
  const world = (p: PlanPoint): PlanPoint => {
    const x = (p[0] - c.a[0]) * scale,
      y = (c.a[1] - p[1]) * scale;
    return [
      c.x + x * Math.cos(angle) - y * Math.sin(angle),
      c.y + x * Math.sin(angle) + y * Math.cos(angle),
    ];
  };
  const p = world(a),
    q = world(b);
  return {
    x: p[0],
    y: p[1],
    run: Math.hypot(q[0] - p[0], q[1] - p[1]),
    heading: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI,
  };
}

/** Gap is clear distance between the OUTSIDE faces of adjacent stringers. No copied vertical dimensions. */
export function returnFlight(
  f: StairFlight,
  side: -1 | 1,
  gap: number
): StairFlight | null {
  if (flightErrors(f).length || !Number.isFinite(gap) || gap < 0 || gap > 30)
    return null;
  const angle = (f.heading * Math.PI) / 180,
    shift = side * (f.width! + (2 * f.stringerWidth) / 12 + gap);
  return {
    ...newFlight(),
    name: `${f.name} return`,
    x: f.x + Math.cos(angle) * f.run! - Math.sin(angle) * shift,
    y: f.y + Math.sin(angle) * f.run! + Math.cos(angle) * shift,
    heading: ((((f.heading + 360) % 360) + 360) % 360) - 180,
    width: f.width,
    bottom: f.top,
    stringerDepth: f.stringerDepth,
    stringerWidth: f.stringerWidth,
    wall: f.wall,
    rails: f.rails,
    railHeight: f.railHeight,
    source: `Return from ${f.name}; ${gap} ft clear stringer gap. Verify landing coverage, run, elevations and source drawing.`,
  };
}

/** 0.3125 → "5/16", 0.5 → "1/2"; anything that is not a sixteenth stays a decimal. */
export function inchFraction(inches: number): string {
  const ticks = Math.round(inches * 16);
  if (
    !Number.isFinite(inches) ||
    Math.abs(inches * 16 - ticks) > 0.01 ||
    ticks <= 0
  )
    return String(inches);
  const whole = Math.floor(ticks / 16),
    part = ticks % 16;
  if (!part) return String(whole);
  const g = [8, 4, 2, 1].find(d => part % d === 0)!;
  return `${whole ? whole + "-" : ""}${part / g}/${16 / g}`;
}
/** The stringer mark: the one entered, else a mark written into the flight name (ST3017), else nothing. */
export function stringerMark(f: Pick<StairFlight, "mark" | "name">): string {
  return (
    f.mark?.trim() || /\b[A-Z]{1,3}\d{3,5}[A-Z]?\b/.exec(f.name)?.[0] || ""
  );
}
/** Section callout for the stringer the way a drawing writes it. */
export function stringerSize(
  f: Pick<
    StairFlight,
    "stringerShape" | "stringerDepth" | "stringerWidth" | "wall"
  >
): string {
  const d = inchFraction(f.stringerDepth),
    b = inchFraction(f.stringerWidth),
    t = inchFraction(f.wall);
  return f.stringerShape === "plate"
    ? `PL${t}X${d}`
    : f.stringerShape === "channel"
      ? `C${d} (${b} flange)`
      : `HSS${d}X${b}X${t}`;
}
/** "Stair 2 · L3 to L4" → "Stair 2". Flights that do not name a stair are grouped as "Stairs". */
export function stairGroup(name: string): string {
  const m = /\bSTAIR\s*#?\s*0*(\d+|[A-Z])\b/i.exec(name);
  return m ? `Stair ${m[1].toUpperCase()}` : "Stairs";
}
