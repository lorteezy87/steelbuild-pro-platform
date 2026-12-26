/**
 * Narrowing an uploaded model on the 3D model view: by level, by piece type, and by a typed mark or name.
 * Pure data in, piece keys out. The viewer applies the result through `ImportLayer.keys`.
 */
import {
  applyImportTransform,
  type ImportedPiece,
  type ImportTransform,
} from "@shared/modelImport";

/** The level value for pieces whose file gave them no storey. */
export const NO_LEVEL = "\u0000no-level";

export type UploadFilter = {
  /** A storey name, NO_LEVEL, or null for every level. */
  level: string | null;
  /** Piece types switched off (PIECE_TYPES keys). */
  off: readonly string[];
};
export const NO_UPLOAD_FILTER: UploadFilter = { level: null, off: [] };
export const uploadFilterOn = (f: UploadFilter) =>
  f.level != null || f.off.length > 0;

type Typed = Pick<ImportedPiece, "ifcType" | "name">;
/**
 * Piece types in the order they are listed. Detailing packages export shipping pieces as assemblies, whose
 * IFC class says nothing about what they are, so an assembly is sorted by the word in its name.
 */
export const PIECE_TYPES: readonly {
  key: string;
  label: string;
  ifc: RegExp;
  name: RegExp;
}[] = [
  {
    key: "column",
    label: "Columns",
    ifc: /^IFCCOLUMN/,
    name: /\bcol(umn)?s?\b|\bpost\b/i,
  },
  {
    key: "beam",
    label: "Beams",
    ifc: /^IFCBEAM/,
    name: /\bbeams?\b|\bgirders?\b|\bjoists?\b|\bpurlins?\b|\brafters?\b/i,
  },
  {
    key: "brace",
    label: "Braces and members",
    ifc: /^IFCMEMBER/,
    name: /\bbrac(e|es|ing)\b|\bstruts?\b|\bgirts?\b|\bhangers?\b/i,
  },
  {
    key: "plate",
    label: "Plates",
    ifc: /^IFCPLATE/,
    name: /\bplates?\b|\bgussets?\b/i,
  },
  {
    key: "stair",
    label: "Stairs and rails",
    ifc: /^IFC(STAIR|RAILING|RAMP)/,
    name: /\bstairs?\b|\bstringers?\b|\brail(s|ing|ings)?\b|\bhandrails?\b|\bguardrails?\b|\bladders?\b|\btreads?\b|\blandings?\b/i,
  },
];
export const OTHER_TYPE = { key: "other", label: "Other assemblies" };

export function pieceType(p: Typed): string {
  const ifc = p.ifcType.toUpperCase();
  if (ifc !== "IFCELEMENTASSEMBLY") {
    const byClass = PIECE_TYPES.find(t => t.ifc.test(ifc));
    return byClass ? byClass.key : OTHER_TYPE.key;
  }
  const name = p.name ?? "";
  // Stairs first: "stair stringer beam" is a stair piece.
  const stair = PIECE_TYPES[4];
  if (stair.name.test(name)) return stair.key;
  return PIECE_TYPES.find(t => t.name.test(name))?.key ?? OTHER_TYPE.key;
}

/** The piece types present, in list order, with how many pieces each has. */
export function pieceTypeCounts(
  pieces: readonly Typed[]
): { key: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const p of pieces) {
    const key = pieceType(p);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...PIECE_TYPES, OTHER_TYPE]
    .filter(t => counts.has(t.key))
    .map(t => ({ key: t.key, label: t.label, count: counts.get(t.key)! }));
}

/**
 * The levels in the upload, lowest first (by the middle piece's height, since the index keeps the storey's
 * name but not its elevation). "No level" is listed last, and only when some pieces have a level.
 */
export function uploadLevels(
  pieces: readonly Pick<ImportedPiece, "storey" | "centre">[]
): { value: string; label: string; count: number }[] {
  const heights = new Map<string, number[]>(),
    counts = new Map<string, number>();
  let loose = 0;
  for (const p of pieces) {
    if (!p.storey) {
      loose++;
      continue;
    }
    counts.set(p.storey, (counts.get(p.storey) ?? 0) + 1);
    if (p.centre) {
      const list = heights.get(p.storey) ?? [];
      list.push(p.centre[2]);
      heights.set(p.storey, list);
    }
  }
  const middle = (name: string) => {
    const list = (heights.get(name) ?? []).slice().sort((a, b) => a - b);
    return list.length ? list[Math.floor(list.length / 2)] : Infinity;
  };
  const named = [...counts.keys()]
    .map(name => ({ name, z: middle(name) }))
    .sort(
      (a, b) =>
        a.z - b.z || a.name.localeCompare(b.name, undefined, { numeric: true })
    )
    .map(({ name }) => ({
      value: name,
      label: name,
      count: counts.get(name)!,
    }));
  if (!named.length) return [];
  return loose
    ? [...named, { value: NO_LEVEL, label: "No level", count: loose }]
    : named;
}

/**
 * The keys left showing, or null when nothing is filtered.
 * `allKeys` is every drawn key of the uploads in view, including reference geometry the index does not
 * track (walls, slabs). Untracked geometry has no level or type: it stays when only types are switched off
 * and hides when one level is chosen, so a level shows that level's steel alone.
 */
export function uploadVisibleKeys(
  pieces: readonly (Typed & Pick<ImportedPiece, "key" | "storey">)[],
  allKeys: Iterable<string>,
  filter: UploadFilter
): Set<string> | null {
  if (!uploadFilterOn(filter)) return null;
  const off = new Set(filter.off),
    tracked = new Map(pieces.map(p => [p.key, p]));
  const out = new Set<string>();
  for (const key of allKeys) {
    const p = tracked.get(key);
    if (!p) {
      if (filter.level == null) out.add(key);
      continue;
    }
    if (off.has(pieceType(p))) continue;
    if (
      filter.level != null &&
      (filter.level === NO_LEVEL ? !!p.storey : p.storey !== filter.level)
    )
      continue;
    out.add(key);
  }
  return out;
}

/** Pieces whose mark, name or profile contains the typed text (case and spacing ignored), marks first. */
export function findPieces<
  T extends Pick<ImportedPiece, "pieceMark" | "name" | "profile">,
>(pieces: readonly T[], query: string): T[] {
  const squash = (s: string | null) =>
    (s ?? "").toLowerCase().replace(/\s+/g, "");
  const q = squash(query);
  if (!q) return [];
  const rank = (p: T) => {
    const mark = squash(p.pieceMark);
    if (mark === q) return 0;
    if (mark.startsWith(q)) return 1;
    if (mark.includes(q)) return 2;
    if (squash(p.name).includes(q)) return 3;
    if (squash(p.profile).includes(q)) return 4;
    return -1;
  };
  return pieces
    .map((p, i) => ({ p, i, r: rank(p) }))
    .filter(x => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(x => x.p);
}

export type ModelBox = {
  min: [number, number, number];
  max: [number, number, number];
};
/** A piece's box from the file, placed in model feet (z up) by the upload's saved placement. */
export function placedBox(box: ModelBox, t: ImportTransform): ModelBox {
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const x of [box.min[0], box.max[0]])
    for (const y of [box.min[1], box.max[1]])
      for (const z of [box.min[2], box.max[2]]) {
        const p = applyImportTransform(t, [x, y, z]);
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], p[i]);
          max[i] = Math.max(max[i], p[i]);
        }
      }
  return { min, max };
}
