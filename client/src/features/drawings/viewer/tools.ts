/** The viewer's tools: names, shortcuts and how each one is used. Shortcuts follow Notch and Bluebeam. */
import type { MarkKind } from "@shared/marks";

/** "cal" sets the scale from a known length; "plugin:<id>" is a plugin's two-point tool. */
export type Tool =
  | "select"
  | "hand"
  | "zoom"
  | "cal"
  | MarkKind
  | `plugin:${string}`;

/**
 * point: one click. drag: drag, or click two corners. free: a freehand stroke.
 * path: drag one straight piece, or click point by point. dots: every click adds one.
 */
export type Gesture = "point" | "drag" | "free" | "path" | "dots";
export type ToolDef = {
  id: Exclude<Tool, `plugin:${string}`>;
  label: string;
  /** shown to people, and read by the key handler */
  key: string;
  group: "view" | "note" | "shape" | "line" | "measure" | "stamp";
  gesture?: Gesture;
  /** its points jump to the drawing's lines */
  snaps?: boolean;
  /** stays on after each markup */
  stays?: boolean;
};

const def = (
  group: ToolDef["group"],
  id: ToolDef["id"],
  label: string,
  key: string,
  gesture?: Gesture,
  more: Pick<ToolDef, "snaps" | "stays"> = {}
): ToolDef => ({ id, label, key, group, gesture, ...more });
const snaps = { snaps: true };
const stays = { stays: true };

export const MARK_TOOLS: ToolDef[] = [
  def("view", "select", "Select", "V"),
  def("view", "hand", "Pan", "Shift+V"),
  def("view", "zoom", "Zoom to area", "Z"),
  def("note", "note", "Note pin", "N", "point"),
  def("note", "text", "Text", "T", "point"),
  def("note", "callout", "Callout", "Q", "drag"),
  def("shape", "cloud", "Cloud", "C", "drag"),
  def("shape", "cloudnote", "Cloud with note", "K", "drag"),
  def("shape", "rect", "Rectangle", "R", "drag"),
  def("shape", "ellipse", "Ellipse", "E", "drag"),
  def("shape", "polygon", "Polygon", "Shift+P", "path", snaps),
  def("line", "line", "Line", "L", "path", snaps),
  def("line", "arrow", "Arrow", "A", "path", snaps),
  def("line", "pen", "Pen", "P", "free", stays),
  def("line", "highlight", "Highlight", "H", "drag", stays),
  def("measure", "length", "Measure length", "M", "path", {
    ...snaps,
    ...stays,
  }),
  def("measure", "area", "Measure area", "Shift+Alt+A", "path", {
    ...snaps,
    ...stays,
  }),
  def("measure", "count", "Count", "Shift+Alt+C", "dots", stays),
  def("stamp", "stamp", "Stamp", "S", "point", stays),
];
const CAL = def(
  "measure",
  "cal",
  "Set scale by known length",
  "",
  "drag",
  snaps
);
export const toolDef = (t: Tool): ToolDef | null =>
  t === "cal" ? CAL : (MARK_TOOLS.find(x => x.id === t) ?? null);

/** The tool a key press picks, or null. Alt combinations read the physical key: Alt changes the letter on a Mac. */
export function toolForKey(e: {
  key: string;
  code: string;
  shiftKey: boolean;
  altKey: boolean;
}): ToolDef | null {
  const letter = e.altKey ? e.code.replace(/^Key/, "") : e.key.toUpperCase();
  const want = `${e.shiftKey ? "Shift+" : ""}${e.altKey ? "Alt+" : ""}${letter}`;
  return MARK_TOOLS.find(t => t.key === want) ?? null;
}

export const KIND_NAMES: Record<string, string> = {
  note: "Note",
  cloud: "Cloud",
  cloudnote: "Cloud with note",
  rect: "Rectangle",
  ellipse: "Ellipse",
  polygon: "Polygon",
  line: "Line",
  arrow: "Arrow",
  pen: "Pen",
  text: "Text",
  callout: "Callout",
  highlight: "Highlight",
  length: "Length",
  area: "Area",
  count: "Count",
  stamp: "Stamp",
};
/** Kinds whose words are drawn on the sheet. */
export const TEXT_KINDS: string[] = ["text", "callout", "cloudnote", "stamp"];
export const MEASURES: string[] = ["length", "area", "count"];
