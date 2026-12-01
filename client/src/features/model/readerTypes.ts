/**
 * Reads the framing on one drawing page: grids, joists and beams with their piece marks, sizes, lengths and what each
 * end lands on, from the page's line work and text (pageGeometry in features/drawings/pdf.ts). Rules only, no AI: every
 * piece traces back to the label and the line it came from, and every piece is a suggestion until a person accepts it.
 * Measured blind on real sheets (SteelBuild docs/model/01-plan.md): joist placement plans ~100%, fabricators' erection
 * plans ~88% of labelled beams right; engineers' design sheets, stair plans and scans are not read.
 * Each label is read in its own frame at any angle (u along the text, v across it, + = below the baseline).
 *
 * Ported line for line from SteelBuild src/modules/model/reader.js, reader version 4 (measured 2026-11-03). Change the
 * rules only with the score script re-run, and bump READER_VERSION with any rule change. Pure: no DOM, no app.
 *
 * Version 5 (2026-11-08, checked on 20 real detailer erection sheets): sizes written with stacked fractions are joined back
 * into one size before anything else (HSS8X6X 1/4, HSS3-1/2X3-1/2X1/4); angles (L, 2L), pipe, plate/flat bar, tees and
 * fractional HSS are sizes; the row under a size is the piece's description (FRAME, COLUMN, ANGLE ASM); a beam's piece
 * mark may be any mark form directly above its size (B12, 501AA101); a COLUMN/POST description is a column; a leader may
 * start at the mark row; a span callout "(N PLC'S)" along a dimension line names the N members the dimension crosses.
 */
import type { PageText, Seg } from "../drawings/pdf";

export type Geo = { w: number; h: number; text?: PageText[]; segs?: Seg[] };

export type Kind = "beam" | "joist";

export type ReadGrid = {
  name: string;
  dir: "H" | "V" | "A";
  at: number | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export type ReadMember = {
  n: number;
  kind: Kind;
  mark: string | null;
  label: string;
  dir: string;
  len: string | null;
  lenFt: number | null;
  ends: string[][];
  liftLb?: number;
  trimmedFt?: number | null;
  via?: "leader";
  at: [number, number, number, number];
  /** the description row under the size (FRAME, COLUMN, ANGLE ASM …), parentheticals removed */
  desc?: string;
};

export type ReadColumn = {
  mark: string;
  label: string;
  x: number;
  y: number;
  desc?: string;
};

export type ReadUnplaced = {
  label: string;
  kind: Kind;
  mark: string | null;
  x?: number;
  y?: number;
  rot?: number;
  note?: string;
  desc?: string;
};

export type ReadOther = {
  label: string;
  mark: string | null;
  view: string;
  desc?: string;
};

export type ReadOut = {
  page: number;
  sheet: { wIn: number; hIn: number };
  v: number;
  scale: {
    ptPerFt: number | null;
    inchesPerFoot: number | null;
    from: string;
    agreed: number;
  };
  grids: ReadGrid[];
  members: ReadMember[];
  columns: ReadColumn[];
  otherViews: ReadOther[];
  unplaced: ReadUnplaced[];
};

export type T = PageText;

export type G = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  lw: number;
  dash: boolean;
  pat: string;
  len: number;
  ang: number;
};

export type Line = { x0: number; y0: number; x1: number; y1: number };

export type Dashed = {
  ox: number;
  oy: number;
  ang: number;
  a: number;
  b: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  len: number;
};

export type Grid = {
  name: string;
  ang: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dir: "H" | "V" | "A";
  at: number | null;
};

export type Member = {
  kind: Kind;
  label: string;
  mark: string | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  lw: number;
  src: { x: number; y: number };
  via?: "leader";
  trimmed?: number;
  n?: number;
  lenFt?: number | null;
  len?: string | null;
  dir?: string;
  ends?: string[][];
  liftLb?: number;
  desc?: string;
};
