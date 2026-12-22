import type { Area } from "./callouts";
import type { MarkKind, MarkStyle, P2, Tool } from "./marks";

/** Shapes shared by the sheet viewer and its parts. */
export type View = { k: number; tx: number; ty: number };
export type Place = { sheetId: number; rev: number; page: number; view: View };
export type After = {
  detail?: string;
  box?: Area;
  focus?: Area;
  view?: View;
  sel?: number[];
};
export type LoadState = {
  status: "loading" | "ready" | "error";
  kind: "pdf" | "image";
  W: number;
  H: number;
  pages: number;
  note: string;
  err: string;
};
/** A shape being drawn. With `clicks` it is placed point by point and follows the pointer between them. */
export type Draft = { kind: Tool; p: P2[]; clicks?: boolean };
/** Words being typed on the sheet: a saved markup's (id), or a new one's (null). */
export type Typing = {
  id: number | null;
  kind: MarkKind;
  pts: P2[];
  text: string;
  color: string;
  style: MarkStyle | null;
};
