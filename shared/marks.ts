/** Markups on a drawing sheet: the kinds, review statuses and styles the server stores and the viewer draws. */
import { z } from "zod";

export const MARK_KINDS = [
  "note",
  "cloud",
  "rect",
  "arrow",
  "pen",
  "text",
  "highlight",
  "length",
  "area",
  "count",
  "line",
  "ellipse",
  "polygon",
  "callout",
  "cloudnote",
  "stamp",
] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

/** Fewest points each kind needs (one unless listed). A callout is its tip and two box corners; a cloud with a note is the cloud's corners and the box's. */
const MIN_POINTS: Partial<Record<MarkKind, number>> = {
  arrow: 2,
  length: 2,
  rect: 2,
  cloud: 2,
  highlight: 2,
  line: 2,
  ellipse: 2,
  stamp: 2,
  area: 3,
  polygon: 3,
  callout: 3,
  cloudnote: 4,
};
/** Why these points can't make this markup, or null. */
export function markPointsProblem(kind: MarkKind, n: number): string | null {
  const min = MIN_POINTS[kind] ?? 1;
  if (n >= min) return null;
  if (kind === "area") return "An area needs at least three points";
  if (min === 2) return "This markup needs two points";
  return `This markup needs at least ${min} points`;
}

/** Kinds numbered N1, N2… on the drawing. */
export const NUMBERED_KINDS: readonly MarkKind[] = [
  "note",
  "text",
  "cloud",
  "callout",
  "cloudnote",
];

export const MARK_STATUSES = [
  "open",
  "accepted",
  "rejected",
  "completed",
] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];
export const MARK_STATUS_NAMES: Record<MarkStatus, string> = {
  open: "Open",
  accepted: "Accepted",
  rejected: "Rejected",
  completed: "Completed",
};

const zHex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** How a markup looks beyond its colour. Anything left out draws the way markups always have. */
export const zMarkStyle = z.object({
  /** line width in screen pixels (points in the PDF) */
  w: z.number().min(0.5).max(12).optional(),
  dash: z.enum(["solid", "dashed", "dotted"]).optional(),
  fill: zHex.nullable().optional(),
  fillOpacity: z.number().min(0.05).max(1).optional(),
  opacity: z.number().min(0.1).max(1).optional(),
  /** text size, as a multiple of the sheet's normal markup text */
  size: z.number().min(0.4).max(5).optional(),
});
export type MarkStyle = z.infer<typeof zMarkStyle>;

/** Removed markups can be brought back (undo) for this long, then they are cleared for good. */
export const MARK_KEEP_DAYS = 30;
export const MAX_SHEET_MARKS = 2000;
