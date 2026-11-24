import {
  flightErrors,
  flightWarnings,
  stringerMark,
  stringerSize,
  type StairFlight,
} from "@shared/stairs";
import type { Model, MPiece, Shape } from "./space";

/** A flight is defined by measured run and elevations; no guessed floor heights or automatic stacking. */
export function buildStairs(flights: StairFlight[]): Model {
  const model: Model = {
    pieces: [],
    cols: [],
    levels: [],
    seqs: ["Stringers", "Treads", "Landings", "Railings"],
    groups: 1,
    unplaced: [],
    noElev: [],
  };
  for (const f of flights) {
    if (flightErrors(f).length) continue;
    const checked = f.confirmed && !flightWarnings(f).length;
    const run = f.run!,
      width = f.width!,
      bottom = f.bottom!,
      top = f.top!,
      n = f.risers!;
    const a = (f.heading * Math.PI) / 180,
      u = [Math.cos(a), Math.sin(a)],
      v = [-u[1], u[0]];
    const point = (
      s: number,
      t: number,
      z: number
    ): [number, number, number] => [
      f.x + u[0] * s + v[0] * t,
      f.y + u[1] * s + v[1] * t,
      z,
    ];
    let index = 0;
    const add = (
      label: string,
      seq: string,
      p0: number[],
      p1: number[],
      shape: Shape,
      size = ""
    ) => {
      const piece: MPiece = {
        key: `stair:${f.id}:${index++}`,
        rid: f.id,
        pid: f.id,
        sid: f.sheetId ?? 0,
        sheet: f.source,
        rev: f.rev ?? 0,
        pg: f.page,
        a: [0, 0, 0, 0],
        g: 0,
        lvl: f.name,
        seq,
        k: "beam",
        mark: label,
        size,
        len: Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]),
        st: checked ? "ok" : "auto",
        lb: null,
        tone: checked ? "ok" : "auto",
        p0: [p0[0], p0[1]],
        p1: [p1[0], p1[1]],
        z: p0[2],
        endZ: p1[2],
        noElev: false,
        shape,
      };
      model.pieces.push(piece);
    };
    const rise = (top - bottom) / n,
      tread = run / (n - 1);
    for (const side of [-1, 1]) {
      const t = side * (width / 2 + f.stringerWidth / 24);
      // A plate stringer is drawn as thin as it is; a channel is drawn at its flange width.
      add(
        stringerMark(f) || `${f.name} · stringer`,
        "Stringers",
        point(0, t, bottom + rise / 2),
        point(run, t, top - rise / 2),
        {
          t: "box",
          d: f.stringerDepth,
          b:
            f.stringerShape === "plate"
              ? Math.max(f.wall, 0.25)
              : f.stringerWidth,
        },
        stringerSize(f)
      );
    }
    for (let i = 0; i < n - 1; i++) {
      const s = (i + 0.5) * tread,
        z = bottom + (i + 1) * rise;
      add(
        `${f.name} · tread ${i + 1}`,
        "Treads",
        point(s, -width / 2, z),
        point(s, width / 2, z),
        { t: "box", d: f.treadThickness ?? 2, b: tread * 12 }
      );
    }
    if (f.landingDepth > 0) {
      const w = f.landingWidth || width,
        s = run + f.landingDepth / 2;
      add(
        `${f.name} · top landing`,
        "Landings",
        point(s, f.landingOffset - w / 2, top),
        point(s, f.landingOffset + w / 2, top),
        { t: "box", d: f.landingThickness ?? 3, b: f.landingDepth * 12 }
      );
    }
    if (f.rails && f.railHeight > 0) {
      const posts = Math.max(1, Math.ceil(run / 4));
      for (const side of [-1, 1]) {
        const t = side * (width / 2 + f.stringerWidth / 24);
        for (let j = 0; j <= posts; j++) {
          const s = (j * run) / posts,
            z = bottom + rise + ((top - bottom - rise) * j) / posts;
          add(
            `${f.name} · rail post`,
            "Railings",
            point(s, t, z),
            point(s, t, z + f.railHeight),
            { t: "box", d: 1, b: 2 },
            "HSS2X1X0.125"
          );
        }
        for (const h of [f.railHeight / 2, f.railHeight])
          add(
            `${f.name} · rail`,
            "Railings",
            point(0, t, bottom + rise + h),
            point(run, t, top + h),
            { t: "box", d: 2, b: 1 },
            "HSS2X1X0.125"
          );
        if (f.landingDepth > 0) {
          const lw = f.landingWidth || width,
            lt = f.landingOffset + (side * lw) / 2;
          add(
            `${f.name} · landing rail`,
            "Railings",
            point(run, lt, top + f.railHeight),
            point(run + f.landingDepth, lt, top + f.railHeight),
            { t: "box", d: 2, b: 1 },
            "HSS2X1X0.125"
          );
          add(
            `${f.name} · landing post`,
            "Railings",
            point(run + f.landingDepth, lt, top),
            point(run + f.landingDepth, lt, top + f.railHeight),
            { t: "box", d: 1, b: 2 },
            "HSS2X1X0.125"
          );
        }
      }
    }
    model.levels.push({ name: f.name, tos: top });
  }
  return model;
}
