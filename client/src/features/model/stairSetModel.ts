import {
  assemblySources,
  textHash,
  type StairSetDraft,
} from "@shared/stairSet";
import { buildStairs } from "./stairModel";
import type { Model, MPiece } from "./space";

export type StairSetDetail = {
  assembly: number;
  name: string;
  refs: string[];
  estimates: string[];
  supported: string[];
  hold: boolean;
  flightId?: string;
};
export type StairSetFilter = {
  assembly?: number;
  component?: string;
  minElevation?: number;
  maxElevation?: number;
};
export function buildStairSetModel(
  draft: StairSetDraft,
  filter: StairSetFilter = {}
) {
  const model: Model = {
    pieces: [],
    cols: [],
    levels: [],
    seqs: [
      "Stringers",
      "Treads",
      "Landings",
      "Railings",
      "Supports",
      "Connections",
    ],
    groups: 1,
    unplaced: [],
    noElev: [],
  };
  const details: Record<string, StairSetDetail> = {};
  for (const assembly of draft.assemblies) {
    if (filter.assembly && assembly.number !== filter.assembly) continue;
    const offset = filter.assembly ? 0 : (assembly.number - 1) * 32;
    const add = (p: MPiece, detail: StairSetDetail) => {
      const candidate = draft.overrides[p.key];
      const override =
        candidate &&
        Object.values(candidate).every(
          v => Number.isFinite(v) && Math.abs(v) <= 10000
        )
          ? candidate
          : undefined;
      const q = {
        ...p,
        p0: [
          p.p0[0] + offset + (override?.dx ?? 0),
          p.p0[1] + (override?.dy ?? 0),
        ] as [number, number],
        p1: [
          p.p1[0] + offset + (override?.dx ?? 0),
          p.p1[1] + (override?.dy ?? 0),
        ] as [number, number],
        z: p.z + (override?.dz ?? 0),
        endZ: (p.endZ ?? p.z) + (override?.dz ?? 0),
        tone: "auto" as const,
        st: "auto" as const,
      };
      if (filter.component && q.seq !== filter.component) return;
      if (
        filter.minElevation != null &&
        Math.max(q.z, q.endZ) < filter.minElevation
      )
        return;
      if (
        filter.maxElevation != null &&
        Math.min(q.z, q.endZ) > filter.maxElevation
      )
        return;
      model.pieces.push(q);
      details[q.key] = override
        ? {
            ...detail,
            estimates: [
              ...detail.estimates,
              "User translation override applied; adjoining components are not moved automatically.",
            ],
          }
        : detail;
    };
    for (const f of assembly.flights) {
      const detail: StairSetDetail = {
        assembly: assembly.number,
        name: f.flight.name,
        refs: f.refs,
        estimates: f.estimates,
        supported: f.supported,
        hold: assembly.hold,
        flightId: f.flight.id,
      };
      const geometryKey = textHash(JSON.stringify(f.flight));
      for (const p of buildStairs([
        { ...f.flight, landingDepth: 0, confirmed: false },
      ]).pieces)
        add({ ...p, key: `${p.key}:${geometryKey}` }, detail);
    }
    for (const l of assembly.landings) {
      const detail: StairSetDetail = {
        assembly: assembly.number,
        name: l.name,
        refs: l.refs,
        estimates: l.estimates,
        supported: [
          `Walking elevation ${l.z.toFixed(5)} ft; see associated flight evidence.`,
        ],
        hold: assembly.hold,
      };
      const member = (
        suffix: string,
        seq: string,
        a: [number, number, number],
        b: [number, number, number],
        d: number,
        w: number,
        size = ""
      ) => {
        const source = assemblySources(draft, assembly)[0];
        add(
          {
            key: `${l.id}:${suffix}`,
            rid: l.id,
            pid: l.id,
            sid: source?.sheetId ?? 0,
            sheet: l.refs[0] || "",
            rev: source?.rev ?? 0,
            pg: source?.page ?? 1,
            a: [0, 0, 0, 0],
            g: 0,
            lvl: `${l.z.toFixed(3)} ft`,
            seq,
            k: "beam",
            mark: `${l.name} · ${suffix}`,
            size,
            len: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
            st: "auto",
            lb: null,
            tone: "auto",
            p0: [a[0], a[1]],
            p1: [b[0], b[1]],
            z: a[2],
            endZ: b[2],
            noElev: false,
            shape: { t: "box", d, b: w },
          },
          {
            ...detail,
            name: `${l.name} · ${suffix}`,
            estimates: [
              ...detail.estimates,
              ...(seq === "Landings"
                ? []
                : [
                    `${seq}: section, placement and connection details are schematic estimates; not fabrication geometry.`,
                  ]),
            ],
          }
        );
      };
      const left = l.x - l.width / 2,
        right = l.x + l.width / 2,
        front = l.y - l.depth / 2,
        back = l.y + l.depth / 2;
      member(
        "platform",
        "Landings",
        [left, l.y, l.z],
        [right, l.y, l.z],
        l.thickness,
        l.depth * 12
      );
      const corners: [
        [number, number],
        [number, number],
        [number, number],
        [number, number],
      ] = [
        [left, front],
        [right, front],
        [right, back],
        [left, back],
      ];
      const steel = l.z - (assembly.number === 3 ? 0.75 : l.thickness / 12);
      for (let k = 0; k < 4; k++) {
        const a = corners[k],
          b = corners[(k + 1) % 4];
        member(
          `frame-${k + 1}`,
          "Supports",
          [...a, steel],
          [...b, steel],
          assembly.number === 3 ? 12 : 6,
          assembly.number === 3 ? 2 : 6,
          assembly.number === 3 ? "HSS12X2X5/16" : "HSS6X6X3/8"
        );
      }
      const count = Math.max(1, Math.ceil(l.width / 2));
      for (let i = 1; i < count; i++) {
        const x = left + (i * l.width) / count;
        member(
          `pan-support-${i}`,
          "Supports",
          [x, front, steel],
          [x, back, steel],
          3,
          3,
          "L3X3X1/4"
        );
      }
      // Guard the back/outer sides, leaving the flight interface open. Rail dimensions remain estimated.
      const flight = assembly.flights.find(f => f.flight.top === l.z)?.flight;
      const outer = flight && flight.heading < 0 ? front : back,
        inner = outer === front ? back : front;
      for (const x of [left, right]) {
        member(
          `guard-post-${x}`,
          "Railings",
          [x, outer, l.z],
          [x, outer, l.z + 3.5],
          2,
          1,
          "HSS2X1X1/8"
        );
        member(
          `side-guard-${x}`,
          "Railings",
          [x, inner, l.z + 3.5],
          [x, outer, l.z + 3.5],
          2,
          1,
          "HSS2X1X1/8"
        );
      }
      for (let i = 1; i <= 8; i++)
        member(
          `guard-infill-${i}`,
          "Railings",
          [left, outer, l.z + (i * 3.5) / 8],
          [right, outer, l.z + (i * 3.5) / 8],
          i === 8 ? 2 : 0.1875,
          i === 8 ? 1 : 0.1875
        );
      member(
        "bearing-beam",
        "Supports",
        [left - 1, outer, steel],
        [right + 1, outer, steel],
        assembly.number === 3 ? 8 : 12,
        assembly.number === 3 ? 8 : 6,
        assembly.number === 3 ? "HSS8X8X1/2" : "HSS12X6X3/8"
      );
      for (const x of [left - 1, right + 1])
        member(
          `bearing-plate-${x}`,
          "Connections",
          [x - 0.4, outer, steel],
          [x + 0.4, outer, steel],
          0.5,
          10
        );
      if (assembly.number === 3 && l.z < 12)
        for (const x of [left, right])
          member(
            `column-${x}`,
            "Supports",
            [x, outer, 0],
            [x, outer, steel],
            4,
            4,
            "HSS4X4X1/4"
          );
      if (assembly.number === 2 && l.z >= 16) {
        const top = assembly.landings.at(-1)!.z + 1;
        for (const x of [left - 1, right + 1])
          if (top > l.z)
            member(
              `hanger-${x}`,
              "Supports",
              [x, outer, steel],
              [x, outer, Math.min(top, l.z + 8)],
              1,
              1
            );
      }
      model.levels.push({
        name: `Stair ${assembly.number}: ${l.z.toFixed(3)} ft`,
        tos: l.z,
      });
    }
  }
  return { model, details };
}
