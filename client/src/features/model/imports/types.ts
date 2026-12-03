import type {
  ImportElement,
  ImportMeta,
  ImportTransform,
} from "@shared/modelImport";
import type { GeometryData, Bounds } from "../three/buildBatches";
import type { FaceRange } from "../three/picking";
import type { Object3D } from "three";

export type ImportBatch = GeometryData & {
  color: [number, number, number, number];
  ranges: FaceRange[];
};
export type ParsedImport = {
  batches: ImportBatch[];
  elements: ImportElement[];
  nodes: Record<string, string>;
  pieceBounds: [string, Bounds][];
  meta: ImportMeta;
  /** IFC only: pieces left out of the picture because their geometry was empty or damaged. */
  skippedGeometry?: number;
  /** GLB only: original UVs, vertex colours, texture maps and PBR materials. Never transferred by IFC workers. */
  display?: Object3D;
};
export type ImportLayer = {
  id: number;
  name: string;
  parsed: ParsedImport;
  transform: ImportTransform;
  visible: boolean;
  opacity: number;
  xray: boolean;
  /** When supplied, only matching tracked units are shown (verification filters). */
  keys?: ReadonlySet<string>;
  stageColors?: ReadonlyMap<string, string>;
};
export type ImportProgress = {
  stage: "uploading" | "reading" | "indexing" | "saving";
  percent: number;
};
export type IfcWorkerResponse =
  | { progress: ImportProgress }
  | { result: ParsedImport }
  | { error: string };
