import { describe, expect, it } from "vitest";
import { defaultImportTransform, METRES_TO_FEET } from "@shared/modelImport";
import {
  NO_LEVEL,
  NO_UPLOAD_FILTER,
  findPieces,
  pieceType,
  pieceTypeCounts,
  placedBox,
  uploadLevels,
  uploadVisibleKeys,
} from "./uploadFilters";

const piece = (
  key: string,
  ifcType: string,
  over: Partial<{
    name: string | null;
    pieceMark: string | null;
    profile: string | null;
    storey: string | null;
    centre: [number, number, number] | null;
  }> = {}
) => ({
  key,
  ifcType,
  name: null,
  pieceMark: null,
  profile: null,
  storey: null,
  centre: null,
  ...over,
});

describe("piece types", () => {
  it("sorts a plain member by its IFC class", () => {
    expect(pieceType(piece("a", "IFCCOLUMN"))).toBe("column");
    expect(pieceType(piece("a", "IFCBEAM"))).toBe("beam");
    expect(pieceType(piece("a", "IFCMEMBER"))).toBe("brace");
    expect(pieceType(piece("a", "IFCPLATE"))).toBe("plate");
    expect(pieceType(piece("a", "IFCSTAIRFLIGHT"))).toBe("stair");
    expect(pieceType(piece("a", "IFCRAILING"))).toBe("stair");
  });
  it("sorts a shipping assembly by the word in its name, stairs first", () => {
    const asm = (name: string | null) =>
      pieceType(piece("a", "IFCELEMENTASSEMBLY", { name }));
    expect(asm("COLUMN")).toBe("column");
    expect(asm("Beam")).toBe("beam");
    expect(asm("VERTICAL BRACE")).toBe("brace");
    expect(asm("Stair stringer beam")).toBe("stair");
    expect(asm("HANDRAIL")).toBe("stair");
    expect(asm("Shipping assembly")).toBe("other");
    expect(asm(null)).toBe("other");
  });
  it("counts only the types present, in list order", () => {
    expect(
      pieceTypeCounts([
        piece("a", "IFCBEAM"),
        piece("b", "IFCELEMENTASSEMBLY", { name: "misc" }),
        piece("c", "IFCCOLUMN"),
        piece("d", "IFCBEAM"),
      ])
    ).toEqual([
      { key: "column", label: "Columns", count: 1 },
      { key: "beam", label: "Beams", count: 2 },
      { key: "other", label: "Other assemblies", count: 1 },
    ]);
  });
});

describe("levels", () => {
  it("lists levels lowest first by the middle piece's height, with No level last", () => {
    const levels = uploadLevels([
      piece("a", "IFCBEAM", { storey: "Roof", centre: [0, 0, 42] }),
      piece("b", "IFCBEAM", { storey: "Level 2", centre: [0, 0, 14] }),
      piece("c", "IFCBEAM", { storey: "Level 2", centre: [0, 0, 13] }),
      piece("d", "IFCCOLUMN", { storey: "Level 2", centre: [0, 0, 60] }),
      piece("e", "IFCBEAM"),
    ]);
    expect(levels).toEqual([
      { value: "Level 2", label: "Level 2", count: 3 },
      { value: "Roof", label: "Roof", count: 1 },
      { value: NO_LEVEL, label: "No level", count: 1 },
    ]);
  });
  it("offers no level tabs when the file names no storeys", () => {
    expect(
      uploadLevels([piece("a", "IFCBEAM"), piece("b", "IFCBEAM")])
    ).toEqual([]);
  });
});

describe("what stays showing", () => {
  const pieces = [
    piece("b1", "IFCBEAM", { storey: "Level 2" }),
    piece("c1", "IFCCOLUMN", { storey: "Level 2" }),
    piece("b2", "IFCBEAM", { storey: "Roof" }),
    piece("b3", "IFCBEAM"),
  ];
  const all = ["b1", "c1", "b2", "b3", "wall"];
  it("filters nothing when no level or type is chosen", () => {
    expect(uploadVisibleKeys(pieces, all, NO_UPLOAD_FILTER)).toBeNull();
  });
  it("keeps untracked reference geometry when only a type is switched off", () => {
    expect([
      ...uploadVisibleKeys(pieces, all, { level: null, off: ["beam"] })!,
    ]).toEqual(["c1", "wall"]);
  });
  it("shows one level's tracked steel alone", () => {
    expect([
      ...uploadVisibleKeys(pieces, all, { level: "Level 2", off: [] })!,
    ]).toEqual(["b1", "c1"]);
    expect([
      ...uploadVisibleKeys(pieces, all, { level: NO_LEVEL, off: [] })!,
    ]).toEqual(["b3"]);
  });
  it("applies level and type together", () => {
    expect([
      ...uploadVisibleKeys(pieces, all, { level: "Level 2", off: ["column"] })!,
    ]).toEqual(["b1"]);
  });
});

describe("find", () => {
  const pieces = [
    piece("a", "IFCBEAM", { pieceMark: "B2-014", profile: "W21X44" }),
    piece("b", "IFCBEAM", { pieceMark: "B2-01", name: "Girder" }),
    piece("c", "IFCCOLUMN", { pieceMark: "C-A1", name: "b2 column" }),
    piece("d", "IFCBEAM", { pieceMark: "XB2-0", profile: "W16X26" }),
  ];
  it("ignores case and spacing and puts the closest marks first", () => {
    expect(findPieces(pieces, " b2 -01 ").map(p => p.key)).toEqual(["b", "a"]);
    expect(findPieces(pieces, "b2").map(p => p.key)).toEqual([
      "a",
      "b",
      "d",
      "c",
    ]);
  });
  it("also finds by name and by profile", () => {
    expect(findPieces(pieces, "girder").map(p => p.key)).toEqual(["b"]);
    expect(findPieces(pieces, "w16").map(p => p.key)).toEqual(["d"]);
  });
  it("finds nothing for empty text", () => {
    expect(findPieces(pieces, "   ")).toEqual([]);
  });
});

describe("a piece's box in model feet", () => {
  it("turns a Y-up file in metres into Z-up feet", () => {
    // A 3 m tall, 0.2 m by 0.4 m piece standing on the file's Y axis.
    const box = placedBox(
      { min: [0, 0, -0.4], max: [0.2, 3, 0] },
      defaultImportTransform()
    );
    expect(box.min[2]).toBeCloseTo(0, 9);
    expect(box.max[2]).toBeCloseTo(3 * METRES_TO_FEET, 9);
    expect(box.max[0] - box.min[0]).toBeCloseTo(0.2 * METRES_TO_FEET, 9);
    expect(box.max[1] - box.min[1]).toBeCloseTo(0.4 * METRES_TO_FEET, 9);
  });
  it("follows the saved placement: moved, turned a quarter and lifted", () => {
    const box = placedBox(
      { min: [0, 0, 0], max: [10, 2, 1] },
      { dx: 100, dy: 50, dz: 7, rotationDeg: 90, scale: 1, upAxis: "z" }
    );
    expect(box.min.map(v => +v.toFixed(6))).toEqual([98, 50, 7]);
    expect(box.max.map(v => +v.toFixed(6))).toEqual([100, 60, 8]);
  });
});
