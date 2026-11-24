import { formatFeetInches, parseLengthInches } from "./feetInches";
import type { StairFlight } from "./stairs";

/**
 * Plain-language help for the stair builder: what each number is, which drawing view it is printed on,
 * what the callout looks like, and which of the job's sheets to open.
 */

/** Read a length the way it is printed on a drawing. Bare numbers are feet; 10'-1", 10' 1 1/2", 121" and +47'-0" all work. */
export function parseFeet(text: string): number | null {
  const s = text
    .trim()
    .replace(/^(?:el\.?|elev\.?|t\.?o\.?s\.?)\s*/i, "")
    .replace(/^\+\s*/, "");
  if (!s) return null;
  // Drawings write 47'-0 and 8'-3 without the inch mark.
  const inches = parseLengthInches(
    /'\s*-?\s*[\d\s/.]+$/.test(s) && !/"$/.test(s) ? `${s}"` : s,
    "ft"
  );
  return inches == null ? null : inches / 12;
}
export function formatFeet(feet: number | null | undefined): string {
  if (feet == null || !Number.isFinite(feet)) return "";
  // Elevations are read in feet, so a value under a foot still shows its feet: 0'-0", 0'-6".
  const text = formatFeetInches(feet * 12, 16).replace("' ", "'-");
  return text.includes("'")
    ? text
    : `${feet < 0 ? "-" : ""}0'-${text.replace(/^-/, "")}`;
}

export type StairFieldKey =
  | "mark"
  | "name"
  | "bottom"
  | "top"
  | "risers"
  | "run"
  | "width"
  | "x"
  | "y"
  | "heading"
  | "landingDepth"
  | "landingWidth"
  | "landingOffset"
  | "stringerDepth"
  | "stringerWidth"
  | "wall"
  | "railHeight";
export type StairView = "plan" | "section" | "detail";
export type StairFieldHelp = {
  label: string;
  what: string;
  where: string;
  looksLike?: string;
  view?: StairView;
  example?: string;
};

export const STAIR_FIELD_HELP: Record<StairFieldKey, StairFieldHelp> = {
  name: {
    label: "Flight name",
    what: "Anything that tells you which flight this is in the field.",
    where:
      "Stair number and levels from the sheet title, plus the stringer mark from the plan.",
    example: "Stair 2 · L3 to L4 · ST3017",
  },
  mark: {
    label: "Stringer mark",
    what: "The piece mark of this flight's stringers. It labels the flight in the 3D model.",
    where: "Stair PLAN sheet, the tag on the stringer; also on the piece list.",
    looksLike: "ST3017",
    view: "plan",
    example: "ST3017",
  },
  bottom: {
    label: "Bottom elevation",
    what: "Height of the walking surface where this flight starts.",
    where: "Stair SECTION or ELEVATION sheet, at the lower landing or floor.",
    looksLike: "EL. +31'-6\"  ·  T.O. LANDING  ·  LEVEL 3",
    view: "section",
    example: "31'-6\"",
  },
  top: {
    label: "Top elevation",
    what: "Height of the walking surface where this flight ends.",
    where: "Same SECTION or ELEVATION view, at the upper landing or floor.",
    looksLike: "EL. +47'-0\"  ·  LEVEL 4",
    view: "section",
    example: "47'-0\"",
  },
  risers: {
    label: "Number of risers",
    what: "How many steps up. Always one more than the number of treads.",
    where: "SECTION view, next to the flight. If only treads are given, add 1.",
    looksLike: '12R @ 7 1/4"  ·  11T @ 11" (11 treads = 12 risers)',
    view: "section",
    example: "12",
  },
  run: {
    label: "Horizontal run",
    what: "Flat distance from the first nosing to the last nosing of this flight.",
    where: "Stair PLAN sheet, the dimension string along the flight.",
    looksLike: '11T @ 11" = 10\'-1"  ·  9 EQ. TREADS = 8\'-3"',
    view: "plan",
    example: "10'-1\"",
  },
  width: {
    label: "Clear width",
    what: "Width of the flight between the stringers.",
    where: "Stair PLAN sheet, the dimension across the flight.",
    looksLike: "3'-8\"  ·  4'-0\" CLR",
    view: "plan",
    example: "3'-8\"",
  },
  x: {
    label: "Start point, left-right (X)",
    what: "Where the bottom nosing sits, measured from one fixed corner you pick for the whole stair.",
    where:
      "PLAN sheet. Easiest: click the bottom and top of the flight on the drawing and use the measured position.",
    view: "plan",
    example: "0",
  },
  y: {
    label: "Start point, up-down (Y)",
    what: "Same fixed corner as X, measured the other way.",
    where: "PLAN sheet. Use the same corner for every flight so they line up.",
    view: "plan",
    example: "0",
  },
  heading: {
    label: "Direction the stair climbs",
    what: "0° climbs to the right on the plan, 90° climbs up the page, 180° to the left, −90° down the page.",
    where:
      "PLAN sheet, the UP arrow on the flight. A switchback return flight is the first flight's direction plus 180°.",
    looksLike: "UP →",
    view: "plan",
    example: "0",
  },
  landingDepth: {
    label: "Top landing depth",
    what: "Length of the landing at the top of this flight, in the direction of travel. 0 = no landing drawn.",
    where: "PLAN sheet, landing dimension.",
    view: "plan",
    example: "5'-0\"",
  },
  landingWidth: {
    label: "Landing width",
    what: "Width of that landing. 0 = same as the flight.",
    where: "PLAN sheet. On a switchback it spans both flights.",
    view: "plan",
    example: "8'-3\"",
  },
  landingOffset: {
    label: "Landing sideways shift",
    what: "Moves the landing left or right of the flight centre. Used on switchbacks.",
    where: "PLAN sheet: half the landing width minus half the flight width.",
    view: "plan",
    example: "2'-3 1/2\"",
  },
  stringerDepth: {
    label: "Stringer depth",
    what: "Depth of the stringer tube or channel.",
    where: "SECTION or DETAIL sheet, or the piece mark list.",
    looksLike: "HSS12X2X5/16  ·  C12X20.7",
    view: "detail",
    example: "12",
  },
  stringerWidth: {
    label: "Stringer width",
    what: "Width of the stringer section.",
    where: "Same callout as the depth: the second number.",
    looksLike: "HSS12X2X5/16 → 2",
    view: "detail",
    example: "2",
  },
  wall: {
    label: "Stringer wall",
    what: "Wall thickness of the tube.",
    where: "Same callout: the last number, as a decimal.",
    looksLike: "5/16 → 0.3125",
    view: "detail",
    example: "0.3125",
  },
  railHeight: {
    label: "Rail height",
    what: "Guard or handrail height above the nosing line. For the picture only.",
    where: "Rail ELEVATION or detail sheet.",
    looksLike: "3'-6\" GUARDRAIL  ·  3'-0\" HANDRAIL",
    view: "section",
    example: "3'-6\"",
  },
};

export type GuideSheet = { id: number; sheet: string; title: string };
/** Sort a job's sheets into the three stair views by their titles. A "section & details" sheet is listed under both. */
export function stairSheets(
  sheets: GuideSheet[],
  flightName = ""
): Record<StairView, GuideSheet[]> {
  const stair = sheets.filter(s =>
    /STAIR|STRINGER|RAIL|TREAD|LANDING/i.test(s.title)
  );
  // "Stair 2 · L3 to L4" narrows the list to the sheets titled for stair 2, when there are any.
  const number = /STAIR\s*#?\s*(\d+)/i.exec(flightName)?.[1];
  const own = number
    ? stair.filter(s =>
        new RegExp(`STAIR\\s*#?\\s*0*${number}(?!\\d)`, "i").test(s.title)
      )
    : [];
  const pool = own.length ? own : stair.length ? stair : sheets;
  const by = (re: RegExp) =>
    pool
      .filter(s => re.test(s.title))
      .sort((a, b) =>
        a.sheet.localeCompare(b.sheet, undefined, { numeric: true })
      );
  return {
    plan: by(/\bPLANS?\b/i),
    section: by(/SECTION|ELEVATION|\bELEV\b/i),
    detail: by(/DETAIL|\bDET\b|SCHEDULE/i),
  };
}

export type StairStep = {
  key: "heights" | "size" | "position" | "check";
  title: string;
  done: boolean;
  missing: string[];
};
/** The four things a flight needs, in the order they are easiest to read off the drawings. */
export function stairSteps(f: StairFlight): StairStep[] {
  const heights = [
    f.bottom == null && "bottom elevation",
    f.top == null && "top elevation",
    f.risers == null && "number of risers",
    f.bottom != null &&
      f.top != null &&
      f.top <= f.bottom &&
      "top must be higher than bottom",
  ].filter(Boolean) as string[];
  const size = [
    f.run == null && "horizontal run",
    f.width == null && "clear width",
  ].filter(Boolean) as string[];
  return [
    {
      key: "heights",
      title: "Heights",
      done: !heights.length,
      missing: heights,
    },
    { key: "size", title: "Size", done: !size.length, missing: size },
    // Position always has a value (0, 0, 0° is a valid first flight), so it is done once the flight can be drawn.
    {
      key: "position",
      title: "Position",
      done: !heights.length && !size.length,
      missing: [],
    },
    {
      key: "check",
      title: "Checked",
      done: f.confirmed,
      missing: f.confirmed ? [] : ["tick the box once it matches the drawings"],
    },
  ];
}

export type StairCheck = { tone: "ok" | "warn"; text: string };
/**
 * What the entered numbers work out to, with a flag when a step size is outside what stairs normally are.
 * Limits are the common IBC egress-stair figures (riser 4 in to 7 in, tread 11 in minimum). The drawings govern.
 */
export function stairChecks(f: StairFlight): StairCheck[] {
  if (
    f.run == null ||
    f.bottom == null ||
    f.top == null ||
    f.risers == null ||
    f.top <= f.bottom
  )
    return [];
  const riser = ((f.top - f.bottom) / f.risers) * 12;
  const tread = (f.run / (f.risers - 1)) * 12;
  const fmt = (inches: number) =>
    formatFeetInches(inches, 16, { inchesOnly: true });
  const checks: StairCheck[] = [
    {
      tone: "ok",
      text: `${f.risers} risers at ${fmt(riser)} · ${f.risers - 1} treads at ${fmt(tread)} · total rise ${formatFeet(f.top - f.bottom)}`,
    },
  ];
  if (riser > 7.0625 || riser < 3.9375)
    checks.push({
      tone: "warn",
      text: `Riser works out to ${fmt(riser)}. Stairs are normally 4" to 7". Recheck the two elevations and the riser count (risers = treads + 1).`,
    });
  if (tread < 10.9375)
    checks.push({
      tone: "warn",
      text: `Tread works out to ${fmt(tread)}. Stairs are normally 11" or more. Recheck the run: it is nosing to nosing and does not include the landings.`,
    });
  else if (tread > 14)
    checks.push({
      tone: "warn",
      text: `Tread works out to ${fmt(tread)}, which is long. The run may include a landing; enter the flight only.`,
    });
  return checks;
}
