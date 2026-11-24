/**
 * The Auto builder's saved result (job settings `auto`): what each analysed drawing page is, and where each plan view on
 * it sits in the model. Built in the browser from the page's text and line work (client/src/features/model/autoBuild.ts),
 * saved through the versioned settings save and validated here on the server. Plan coordinates are feet (x east, y north);
 * page coordinates are the PDF page units the reads use.
 *
 * Only reads that the grid-line rules cannot place use it, so models placed by grid lines never change because of it.
 */
import { z } from "zod";

const num = (lo: number, hi: number) => z.number().finite().min(lo).max(hi);
const str = (n: number) => z.string().max(n);

export const AUTO_VERSION = 1;
/** What a sheet page is, for placing it and for saying why it is or is not in the model. */
export const SHEET_ROLES = [
  "plan",
  "foundation",
  "elevation",
  "details",
  "isometric",
  "stair",
  "other",
] as const;
export type SheetRole = (typeof SHEET_ROLES)[number];
export const ROLE_TEXT: Record<SheetRole, string> = {
  plan: "framing plan",
  foundation: "anchor bolt / foundation plan — no steel framing to model",
  elevation: "elevations — not a plan; heights are read from them",
  details: "sections and details — not a plan",
  isometric: "isometric view — reference only, not modeled",
  stair: "stair sheet — model it in the Stair builder",
  other: "not a framing plan",
};

export const autoViewSchema = z.object({
  /** the view's title as drawn */
  title: str(160),
  /** title anchor on the page (left end of its baseline) and its width: pieces belong to the view whose title is below them */
  tx: num(-1e5, 1e5),
  ty: num(-1e5, 1e5),
  tw: num(0, 1e5),
  kind: z.enum([
    "plan",
    "elevation",
    "section",
    "detail",
    "isometric",
    "other",
  ]),
  /** top of steel for the view, feet; null: none found */
  tos: num(-2000, 20000).nullable(),
  /** the note it came from */
  tosText: str(120).default(""),
  /** where the view sits: plan = page/ppf + shift; null when it is not placed (not a plan view) */
  dx: num(-1e6, 1e6).nullable(),
  dy: num(-1e6, 1e6).nullable(),
  /** model group (views joined by match lines share one) */
  g: z.number().int().min(0).max(5000).nullable(),
  /** how it was placed, for the report */
  via: str(160).default(""),
});
export type AutoView = z.infer<typeof autoViewSchema>;

export const autoReadSchema = z.object({
  /** read key (sheet id : revision : page) */
  key: str(40),
  sheet: str(60),
  role: z.enum(SHEET_ROLES),
  views: z.array(autoViewSchema).max(16).default([]),
  /** short findings for the report (match lines, grade, what was skipped) */
  notes: z.array(str(200)).max(12).default([]),
});
export type AutoRead = z.infer<typeof autoReadSchema>;

export const autoPlanSchema = z.object({
  v: z.literal(AUTO_VERSION),
  at: str(40),
  /** finish grade (or base) elevation from the drawings, feet; null: none found */
  base: num(-2000, 20000).nullable(),
  baseText: str(120).default(""),
  reads: z.array(autoReadSchema).max(1500),
  /** model groups made by the Auto builder */
  groups: z.number().int().min(0).max(5000),
  notes: z.array(str(240)).max(40).default([]),
});
export type AutoPlan = z.infer<typeof autoPlanSchema>;

/** What a sheet is from its title. Stair is only said of a sheet whose title says STAIR. */
export function roleOfTitle(title: string | null | undefined): SheetRole {
  const t = String(title || "").toUpperCase();
  if (/\bSTAIRS?\b/.test(t)) return "stair";
  if (/\bISOMETRIC|\b3-?D\s+VIEW|\bAXONOMETRIC/.test(t)) return "isometric";
  if (/ANCHOR\s*BOLT|\bFOUNDATION|\bBASE\s*PLATE|\bEMBED/.test(t))
    return "foundation";
  if (/\bPLANS?\b/.test(t)) return "plan";
  if (/\bELEVATIONS?\b/.test(t)) return "elevation";
  if (/\bSECTIONS?\b|\bDETAILS?\b/.test(t)) return "details";
  return "other";
}

/**
 * Sheets the grid placement never places (the same sheets as before; only the reason given changed): stair and isometric
 * sheets, and elevations or sections whose title has no PLAN. → the reason, or null when the sheet may be placed.
 */
export function notPlacedByTitle(
  title: string | null | undefined
): string | null {
  const t = String(title || "");
  if (/\bSTAIR/i.test(t)) return ROLE_TEXT.stair;
  if (/\bISOMETRIC/i.test(t)) return ROLE_TEXT.isometric;
  if (!/\bPLAN\b/i.test(t) && /\bELEVATION/i.test(t))
    return ROLE_TEXT.elevation;
  if (!/\bPLAN\b/i.test(t) && /\bSECTION/i.test(t)) return ROLE_TEXT.details;
  return null;
}

/**
 * Which view a point on the page belongs to: a view's title sits under the view, so the nearest title below the point,
 * with horizontal distance from the title counted too (views side by side). Falls back to the nearest title.
 * → index into views, or -1 when there are none.
 */
export function viewOf(
  views: readonly { tx: number; ty: number; tw: number }[],
  x: number,
  y: number
): number {
  let best = -1,
    bs = Infinity;
  views.forEach((v, i) => {
    if (v.ty < y - 20) return;
    const gap = Math.max(0, v.tx - x, x - (v.tx + v.tw)),
      s = v.ty - y + 1.5 * gap;
    if (s < bs) {
      bs = s;
      best = i;
    }
  });
  if (best >= 0) return best;
  views.forEach((v, i) => {
    const s = Math.hypot(v.tx + v.tw / 2 - x, v.ty - y);
    if (s < bs) {
      bs = s;
      best = i;
    }
  });
  return best;
}
