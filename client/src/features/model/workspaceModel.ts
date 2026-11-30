import { assemblySources, textHash } from "../../../../shared/stairSet";
import {
  recordCurrent,
  type Correction,
  type Workspace,
} from "../../../../shared/workspace";
import { MD, type SheetLite, type ReadRec, type Settings } from "./domain";
import { MS, type MPiece, type Model } from "./space";
import { buildStairs } from "./stairModel";
import { buildStairSetModel } from "./stairSetModel";
import {
  importPieceLabel,
  type ImportedPiece,
} from "../../../../shared/modelImport";
export type WorkspacePiece = {
  key: string;
  name: string;
  fingerprint: string;
  scope: string;
  category: string;
  geometry: MPiece | null;
  source: { sheetId: number; rev: number; page: number }[];
  estimated: boolean;
  sourceStale: boolean;
  imported?: ImportedPiece;
};
/** The verification group one generated stair's pieces are listed under. */
export function stairSetScope(
  set: Settings["stairSet"],
  assembly: number | undefined
) {
  const found = set?.assemblies.find(a => a.number === assembly);
  return set && found ? `${set.title} ${found.name}` : "";
}

export function buildWorkspaceCatalog(
  sheets: SheetLite[],
  recs: ReadRec[],
  cfg: Settings,
  imported?: ImportedPiece[]
): WorkspacePiece[] {
  const out: WorkspacePiece[] = [];
  const revisions = (sources: WorkspacePiece["source"]) =>
    sources.map(s => [
      s.sheetId,
      s.rev,
      sheets.find(x => x.id === s.sheetId)?.revs.find(r => r.n === s.rev)
        ?.identity ?? null,
      MD.curRev(sheets.find(x => x.id === s.sheetId) ?? { revs: [] })?.n ??
        null,
    ]);
  const add = (
    key: string,
    name: string,
    scope: string,
    category: string,
    geometry: MPiece | null,
    source: WorkspacePiece["source"],
    identity: unknown,
    estimated: boolean
  ) => {
    const fp = JSON.stringify([
      identity,
      geometry && [
        geometry.p0,
        geometry.p1,
        geometry.z,
        geometry.endZ,
        geometry.shape,
      ],
      revisions(source),
    ]);
    out.push({
      key,
      name,
      scope,
      category,
      geometry: geometry ? { ...geometry, key } : null,
      source,
      estimated,
      fingerprint: textHash(fp) + textHash(fp.split("").reverse().join("")),
      sourceStale: source.some(
        s =>
          MD.curRev(sheets.find(x => x.id === s.sheetId) ?? { revs: [] })?.n !==
          s.rev
      ),
    });
  };
  const frame = MS.build(sheets, recs, cfg),
    byKey = new Map(frame.pieces.map(p => [p.key, p]));
  for (const r of MD.rows(sheets, recs, cfg))
    add(
      "framing:" + r.key,
      MD.pieceName(r),
      "Framing",
      r.k,
      byKey.get(r.key) ?? null,
      [{ sheetId: r.sid, rev: r.rev, page: r.pg }],
      [r.a, r.size, r.len, recs.find(q => q.key === r.rid)?.id],
      r.st === "auto"
    );
  for (const c of frame.cols) {
    const r = recs.find(r => r.key === c.rid)!;
    const p: MPiece = {
      ...c,
      pid: c.key,
      rev: r.rev,
      pg: r.pg,
      a: [0, 0, 0, 0],
      k: "beam",
      len: c.z1 - c.z0,
      st: "auto",
      lb: null,
      p0: c.xy,
      p1: c.xy,
      z: c.z0,
      endZ: c.z1,
      noElev: c.stub,
    };
    add(
      "framing:" + c.key,
      c.mark || "Column",
      "Framing",
      "Column",
      p,
      [{ sheetId: c.sid, rev: r.rev, page: r.pg }],
      [c, r.id],
      true
    );
  }
  for (const flight of cfg.stairs ?? [])
    for (const p of buildStairs([flight]).pieces)
      add(
        "manual:" + p.key,
        p.mark,
        "Manual stairs",
        p.seq,
        p,
        flight.sheetId && flight.rev != null
          ? [{ sheetId: flight.sheetId, rev: flight.rev, page: flight.page }]
          : [],
        flight,
        !flight.confirmed
      );
  if (cfg.stairSet) {
    const set = cfg.stairSet,
      built = buildStairSetModel(set);
    const sources = new Map(
      set.assemblies.map(a => [
        a.number,
        assemblySources(set, a).map(s => ({
          sheetId: s.sheetId,
          rev: s.rev,
          page: s.page,
        })),
      ])
    );
    for (const p of built.model.pieces) {
      const detail = built.details[p.key];
      const source = sources.get(detail.assembly) ?? [];
      add(
        `${set.ns}:${p.key}`,
        p.mark,
        stairSetScope(set, detail.assembly),
        p.seq,
        p,
        source,
        [set.sourceKey, p.key],
        true
      );
    }
  }
  for (const piece of imported ?? [])
    out.push({
      key: piece.key,
      name: importPieceLabel(piece).slice(0, 250),
      fingerprint: piece.fingerprint,
      scope: "Imported model",
      category: piece.ifcType.replace(/^IFC/, ""),
      geometry: null,
      source: [],
      estimated: false,
      sourceStale: false,
      imported: piece,
    });
  return out;
}
export function correctedPiece(p: MPiece, c: Correction | undefined): MPiece {
  if (!c) return p;
  return {
    ...p,
    p0: c.p0,
    p1: c.p1,
    z: c.z,
    endZ: c.endZ,
    len: Math.hypot(c.p1[0] - c.p0[0], c.p1[1] - c.p0[1], c.endZ - c.z),
    shape: { ...p.shape, d: c.depth, b: c.width },
    tone: "auto",
  };
}
export function workspaceModel(
  pieces: WorkspacePiece[],
  workspace: Workspace,
  original = false,
  stage?: string
): Model {
  const model: Model = {
    pieces: [],
    cols: [],
    groups: 1,
    levels: [],
    seqs: stage ? ["Not recorded", "Complete"] : [],
    unplaced: [],
    noElev: [],
  };
  for (const p of pieces) {
    if (!p.geometry) continue;
    const r = recordCurrent(workspace[p.key], p.fingerprint)
      ? workspace[p.key]
      : undefined;
    const q = correctedPiece(p.geometry, original ? undefined : r?.correction);
    model.pieces.push({
      ...q,
      seq: stage
        ? r?.stages[stage as keyof typeof r.stages]
          ? "Complete"
          : "Not recorded"
        : q.seq,
    });
  }
  if (!stage) model.seqs = [...new Set(model.pieces.map(p => p.seq))];
  return model;
}

export function evidenceIsCurrent(
  e: { sheetId: number; rev: number; sourceIdentity?: string },
  sheets: SheetLite[]
) {
  const current = MD.curRev(
    sheets.find(s => s.id === e.sheetId) ?? { revs: [] }
  );
  return (
    !!current &&
    current.n === e.rev &&
    !!e.sourceIdentity &&
    current.identity === e.sourceIdentity
  );
}
