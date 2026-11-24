/**
 * Imported 3D models (IFC / GLB) — contract shared by the upload route, the modelImports router, the
 * verification/erection catalog and the browser loaders. Keep this file dependency-free apart from zod.
 *
 * Units: the element index and transforms are in feet / pounds. Loaders convert from the file's units
 * (web-ifc and glTF both deliver metres, Y-up) using the import's transform (scale + up axis).
 */
import { z } from "zod";

/** Largest accepted upload (bytes). */
export const MAX_IMPORT_BYTES = 150 * 1024 * 1024;
/** Above this size the UI warns that tablets/phones may struggle. */
export const LARGE_IMPORT_WARN_BYTES = 60 * 1024 * 1024;
/** Most indexed (trackable) elements per import. */
export const MAX_IMPORT_ELEMENTS = 200_000;
/** Most elements per saveElements call. */
export const IMPORT_ELEMENT_CHUNK = 2_000;

export const IMPORT_FORMATS = ["ifc", "glb"] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];
export const IMPORT_STATUSES = ["processing", "ready", "failed"] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** File extension → format (lower-case, without dot). */
export function formatFromFileName(fileName: string): ImportFormat | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(fileName.trim());
  const ext = m?.[1]?.toLowerCase();
  return ext === "ifc" ? "ifc" : ext === "glb" ? "glb" : null;
}

export type DetectedFormat =
  | { format: "glb"; version: number }
  | { format: "ifc"; schema: string | null };

/**
 * Detect the format from the first bytes of the file (pass at least the first 64 KB for IFC so the
 * FILE_SCHEMA header is included). GLB: magic "glTF" + uint32 LE version 2. IFC: STEP physical file
 * ("ISO-10303-21;" after an optional UTF-8 BOM / whitespace); schema read from FILE_SCHEMA when present.
 * Returns null for anything else (including glTF 1.0 binaries and zipped .ifczip files).
 */
export function detectImportFormat(head: Uint8Array): DetectedFormat | null {
  if (
    head.length >= 12 &&
    head[0] === 0x67 &&
    head[1] === 0x6c &&
    head[2] === 0x54 &&
    head[3] === 0x46
  ) {
    const version =
      head[4] | (head[5] << 8) | (head[6] << 16) | (head[7] << 24);
    return version === 2 ? { format: "glb", version } : null;
  }
  let i = 0;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) i = 3;
  while (
    i < head.length &&
    (head[i] === 0x20 ||
      head[i] === 0x09 ||
      head[i] === 0x0a ||
      head[i] === 0x0d)
  )
    i++;
  const magic = "ISO-10303-21;";
  if (head.length - i < magic.length) return null;
  for (let k = 0; k < magic.length; k++)
    if (head[i + k] !== magic.charCodeAt(k)) return null;
  const text = latin1(head.subarray(i, Math.min(head.length, i + 65536)));
  const s = /FILE_SCHEMA\s*\(\s*\(\s*'([^']{1,40})'/i.exec(text);
  return { format: "ifc", schema: s ? s[1].toUpperCase() : null };
}

/** IFC schemas we accept (FILE_SCHEMA value, upper-case, prefix match e.g. IFC4X3_ADD2). */
export const SUPPORTED_IFC_SCHEMAS = ["IFC2X3", "IFC4", "IFC4X3"] as const;
export function ifcSchemaSupported(schema: string | null): boolean {
  if (!schema) return true; // header without schema: let the parser decide
  const s = schema.toUpperCase();
  return SUPPORTED_IFC_SCHEMAS.some(
    p =>
      s === p ||
      s.startsWith(p + "_") ||
      (p === "IFC4X3" && s.startsWith("IFC4X3"))
  );
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/* ------------------------------------------------------------------------------------------------ */
/* Pieces / erection tracking keys                                                                  */
/* ------------------------------------------------------------------------------------------------ */

/** IFC GlobalId: 22 characters of the IFC base-64 alphabet. */
export const IFC_GUID_RE = /^[0-9A-Za-z_$]{22}$/;
export const IMPORT_KEY_PREFIX = "ifc:";
/** Erection-tracking key of an imported IFC piece. Stable across re-issued models (same GlobalId). */
export const importPieceKey = (guid: string) => `${IMPORT_KEY_PREFIX}${guid}`;
export const isImportPieceKey = (key: string) =>
  key.startsWith(IMPORT_KEY_PREFIX) &&
  IFC_GUID_RE.test(key.slice(IMPORT_KEY_PREFIX.length));
export const guidOfImportKey = (key: string): string | null =>
  isImportPieceKey(key) ? key.slice(IMPORT_KEY_PREFIX.length) : null;

/**
 * IFC classes indexed as trackable erection units. When the file has IFCELEMENTASSEMBLY entities
 * (Tekla / SDS2 / Advance shipping pieces), the assembly is the unit and its parts are not indexed
 * separately (the viewer resolves a picked part to its assembly). Members not inside an assembly are
 * indexed themselves.
 */
export const TRACKABLE_IFC_TYPES = [
  "IFCELEMENTASSEMBLY",
  "IFCBEAM",
  "IFCCOLUMN",
  "IFCMEMBER",
  "IFCPLATE",
  "IFCSTAIR",
  "IFCSTAIRFLIGHT",
  "IFCRAILING",
  "IFCRAMP",
  "IFCRAMPFLIGHT",
] as const;
export const isTrackableIfcType = (t: string) =>
  (TRACKABLE_IFC_TYPES as readonly string[]).includes(t.toUpperCase());

/* ------------------------------------------------------------------------------------------------ */
/* Schemas                                                                                          */
/* ------------------------------------------------------------------------------------------------ */

const optText = (max: number) =>
  z
    .string()
    .max(max * 4)
    .transform(s =>
      s
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, max)
    )
    .nullish()
    .transform(s => (s ? s : null));
const optNum = (min: number, max: number) =>
  z
    .number()
    .finite()
    .min(min)
    .max(max)
    .nullish()
    .transform(v => v ?? null);

export const importNameSchema = z.string().trim().min(1).max(160);

/** One indexed element as sent by the browser (saveElements). */
export const importElementSchema = z.object({
  guid: z.string().regex(IFC_GUID_RE, "Invalid IFC GlobalId"),
  ifcType: z
    .string()
    .trim()
    .max(64)
    .transform(s => s.toUpperCase())
    .refine(isTrackableIfcType, "Not a trackable IFC class"),
  name: optText(255),
  pieceMark: optText(120),
  profile: optText(120),
  material: optText(120),
  lengthFt: optNum(0, 10_000),
  weightLb: optNum(0, 2_000_000),
  storey: optText(120),
  cx: optNum(-1_000_000, 1_000_000),
  cy: optNum(-1_000_000, 1_000_000),
  cz: optNum(-1_000_000, 1_000_000),
});
export type ImportElementInput = z.input<typeof importElementSchema>;
export type ImportElement = z.output<typeof importElementSchema>;

/**
 * Placement of an import in model space (feet, Z-up like the drawing model):
 * model = R_z(rotationDeg) · (S · upConvert(fileCoords)) + (dx, dy, dz)
 * where S = scale (file unit → feet; metres → 3.28084) and upConvert maps a Y-up file to Z-up
 * (x, y, z) → (x, -z, y) when upAxis = "y".
 */
export const importTransformSchema = z.object({
  dx: z.number().finite().min(-1_000_000).max(1_000_000),
  dy: z.number().finite().min(-1_000_000).max(1_000_000),
  dz: z.number().finite().min(-1_000_000).max(1_000_000),
  rotationDeg: z.number().finite().min(-360).max(360),
  scale: z.number().finite().min(0.0001).max(10_000),
  upAxis: z.enum(["y", "z"]),
});
export type ImportTransform = z.infer<typeof importTransformSchema>;
export const METRES_TO_FEET = 3.280839895013123;
export const defaultImportTransform = (): ImportTransform => ({
  dx: 0,
  dy: 0,
  dz: 0,
  rotationDeg: 0,
  scale: METRES_TO_FEET,
  upAxis: "y",
});

/** File metadata gathered by the browser loader (all optional, display only). */
export const importMetaSchema = z
  .object({
    schema: optText(40),
    application: optText(200),
    author: optText(200),
    organization: optText(200),
    description: optText(500),
    lengthUnit: optText(40),
    /** Shift applied by the loader to bring far-from-origin (georeferenced) files near the origin, metres. */
    originShift: z
      .tuple([z.number().finite(), z.number().finite(), z.number().finite()])
      .nullish(),
    meshCount: z.number().int().min(0).max(100_000_000).nullish(),
    triangleCount: z.number().int().min(0).max(2_000_000_000).nullish(),
    assemblies: z.number().int().min(0).max(10_000_000).nullish(),
  })
  .strip();
export type ImportMeta = z.output<typeof importMetaSchema>;

/* ------------------------------------------------------------------------------------------------ */
/* Catalog piece (erection tracking)                                                                */
/* ------------------------------------------------------------------------------------------------ */

/** An indexed IFC element as it joins the verification / erection catalog. */
export type ImportedPiece = {
  key: string; // importPieceKey(guid)
  fingerprint: string; // importPieceFingerprint(...)
  importId: number;
  importName: string;
  guid: string;
  ifcType: string;
  name: string | null;
  pieceMark: string | null;
  profile: string | null;
  material: string | null;
  lengthFt: number | null;
  weightLb: number | null;
  storey: string | null;
  /** Centre in model feet after the import's transform (null when the loader gave no centre). */
  centre: [number, number, number] | null;
};

/** Concurrency fingerprint of an imported piece (changes when its import or recorded properties change). */
export function importPieceFingerprint(
  importId: number,
  el: Pick<
    ImportElement,
    "guid" | "ifcType" | "pieceMark" | "profile" | "lengthFt" | "weightLb"
  >
): string {
  const s = [
    importId,
    el.guid,
    el.ifcType,
    el.pieceMark ?? "",
    el.profile ?? "",
    el.lengthFt ?? "",
    el.weightLb ?? "",
  ].join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `ifc1:${importId}:${h.toString(36)}`;
}

/** Apply an import transform to a point in file coordinates (file units, file up-axis) → model feet. */
export function applyImportTransform(
  t: ImportTransform,
  p: readonly [number, number, number]
): [number, number, number] {
  const s = t.scale;
  const x = p[0] * s;
  let y = p[1] * s,
    z = p[2] * s;
  if (t.upAxis === "y") {
    const yy = -z;
    z = y;
    y = yy;
  }
  const r = (t.rotationDeg * Math.PI) / 180;
  const c = Math.cos(r),
    n = Math.sin(r);
  return [x * c - y * n + t.dx, x * n + y * c + t.dy, z + t.dz];
}

/** The display label of an imported piece (piece mark first, as erectors call it). */
export const importPieceLabel = (
  p: Pick<ImportedPiece, "pieceMark" | "name" | "profile" | "ifcType">
) => p.pieceMark || p.name || p.profile || p.ifcType.replace(/^IFC/, "");
