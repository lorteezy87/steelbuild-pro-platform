import { stairGroup, type StairFlight } from "@shared/stairs";
import type { Model, MPiece } from "./space";
import { buildStairs } from "./stairModel";

/**
 * The job's whole 3D model: the framing placed from plans, plus the stairs built in the Stair builder.
 *
 * Stairs are entered from their own corner, not from the building grid, so they cannot be dropped onto the framing.
 * Each stair is set down beside the framing, to the east, in the order of its number. That is the same rule the
 * framing model uses for plans that share no grid lines. Flights of one stair keep their positions relative to each other.
 */
export type StairLayer = {
  group: string;
  flights: number;
  checked: number;
  pieces: number;
  dx: number;
  dy: number;
};
export type CombinedModel = Model & {
  stairLayers: StairLayer[];
  stairsNotDrawn: string[];
};
export type ModelFilter = { lvl?: string; seq?: string; done?: boolean };

export const STAIR_KEY = "stair:";
export const isStairKey = (key: string) => key.startsWith(STAIR_KEY);
const GAP = 20;
const naturally = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true });

type Box = { x0: number; y0: number; x1: number; y1: number };
const boxOf = (points: [number, number][]): Box | null =>
  points.length
    ? points.reduce<Box>(
        (b, [x, y]) => ({
          x0: Math.min(b.x0, x),
          y0: Math.min(b.y0, y),
          x1: Math.max(b.x1, x),
          y1: Math.max(b.y1, y),
        }),
        { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
      )
    : null;

/**
 * `base` is the framing model already filtered; `whole` is the unfiltered framing model, so a stair stays in the same
 * place when a level or sequence filter hides part of the framing. `sheetName` gives the sheet number for a sheet id.
 */
export function withStairs(
  base: Model,
  whole: Model,
  flights: StairFlight[],
  filter: ModelFilter = {},
  sheetName: (id: number) => string | undefined = () => undefined
): CombinedModel {
  const built = buildStairs(flights);
  const drawn = new Set(built.pieces.map(p => p.rid));
  const stairsNotDrawn = flights.filter(f => !drawn.has(f.id)).map(f => f.name);
  const byId = new Map(flights.map(f => [f.id, f]));
  const groups = [
    ...new Set(
      flights.filter(f => drawn.has(f.id)).map(f => stairGroup(f.name))
    ),
  ].sort(naturally);

  const framing = boxOf([
    ...whole.pieces.flatMap(p => [p.p0, p.p1]),
    ...whole.cols.map(c => c.xy),
  ]);
  let east = framing ? framing.x1 + GAP : 0;
  const south = framing ? framing.y0 : 0;
  const pieces: MPiece[] = [];
  const stairLayers: StairLayer[] = [];
  const levels: Model["levels"] = [];

  for (const group of groups) {
    const own = built.pieces.filter(
      p => stairGroup(byId.get(p.rid)!.name) === group
    );
    const box = boxOf(own.flatMap(p => [p.p0, p.p1]))!;
    const dx = east - box.x0,
      dy = south - box.y0;
    east += box.x1 - box.x0 + GAP;
    const groupFlights = flights.filter(
      f => drawn.has(f.id) && stairGroup(f.name) === group
    );
    levels.push({
      name: group,
      tos: Math.max(...groupFlights.map(f => f.top!)),
    });
    // A sequence filter picks an erection sequence of the framing; stairs are not in those, so they step aside.
    const shown =
      (!filter.lvl || filter.lvl === group) && !filter.seq
        ? own.filter(p => !filter.done || p.st === "ok")
        : [];
    for (const p of shown) {
      const flight = byId.get(p.rid)!;
      const stringer = p.seq === "Stringers";
      pieces.push({
        ...p,
        p0: [p.p0[0] + dx, p.p0[1] + dy],
        p1: [p.p1[0] + dx, p.p1[1] + dy],
        lvl: group,
        // Only stringers carry a piece mark. Treads, landings and rails are drawn for the picture and are not labeled.
        mark: stringer ? p.mark : "",
        // Rail and tread sizes are placeholders, so they are kept out of the size field (and off the labels).
        size: stringer ? p.size : "",
        desc: `${stringer ? "Stringer" : p.mark.split(" · ").pop()}${stringer ? "" : " (illustrative)"} · ${flight.name} · from the Stair builder${flight.confirmed ? "" : " (not checked yet)"}`,
        sheet:
          (flight.sheetId != null && sheetName(flight.sheetId)) ||
          "Stair builder",
        seq: "",
      });
    }
    stairLayers.push({
      group,
      flights: groupFlights.length,
      checked: groupFlights.filter(f => f.confirmed).length,
      pieces: shown.length,
      dx,
      dy,
    });
  }
  return {
    ...base,
    pieces: [...base.pieces, ...pieces],
    levels: [...base.levels, ...levels],
    groups: base.groups + groups.length,
    stairLayers,
    stairsNotDrawn,
  };
}

/** Which model the 3D view shows when a job has both one built from the drawings and an uploaded file (IFC or GLB). */
export type ModelSource = "built" | "uploaded" | "both";
export const MODEL_SOURCES: {
  value: ModelSource;
  label: string;
  hint: string;
}[] = [
  {
    value: "built",
    label: "Built from drawings",
    hint: "Framing placed from the plans and stairs from the Stair builder",
  },
  {
    value: "uploaded",
    label: "Uploaded model",
    hint: "The IFC or GLB files turned on under Uploaded models",
  },
  { value: "both", label: "Both", hint: "Both at once, overlaid" },
];
/**
 * The source actually shown. There is only a choice when both exist; with one of them (or neither) everything shows.
 * With both and no saved choice the uploaded model wins: it is the fabricator's geometry, the built one is an approximation.
 */
export function modelSource(
  choice: string | null | undefined,
  hasBuilt: boolean,
  hasUploaded: boolean
): { source: ModelSource; canChoose: boolean } {
  if (!hasBuilt || !hasUploaded) return { source: "both", canChoose: false };
  return {
    source:
      choice === "built" || choice === "both" || choice === "uploaded"
        ? choice
        : "uploaded",
    canChoose: true,
  };
}
const sourceKey = (projectId: number) => `sb-model-source:${projectId}`;
export function readModelSource(projectId: number): string | null {
  try {
    return localStorage.getItem(sourceKey(projectId));
  } catch {
    return null;
  }
}
export function writeModelSource(projectId: number, source: ModelSource) {
  try {
    localStorage.setItem(sourceKey(projectId), source);
  } catch {
    /* not kept across visits */
  }
}
