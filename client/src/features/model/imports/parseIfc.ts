import * as THREE from "three";
import type { IfcAPI } from "web-ifc";
import {
  detectImportFormat,
  ifcSchemaSupported,
  importElementSchema,
} from "@shared/modelImport";
import { createIfcIndex, text, type IfcLine, type IfcReader } from "./ifcIndex";
import { ImportBatchBuilder } from "./batches";
import type { ImportProgress, ParsedImport } from "./types";

/** Runs entirely off the UI thread. web-ifc emits metres/Y-up, with no origin recentering. */
export function parseIfc(
  api: IfcAPI,
  bytes: Uint8Array,
  importId: number,
  progress: (p: ImportProgress) => void
): ParsedImport {
  const detected = detectImportFormat(bytes.subarray(0, 65536));
  if (detected?.format !== "ifc" || !ifcSchemaSupported(detected.schema))
    throw new Error(
      "Wrong or unsupported IFC file. Choose IFC2X3, IFC4 or IFC4X3."
    );
  const model = api.OpenModel(bytes, {
    COORDINATE_TO_ORIGIN: false,
    CIRCLE_SEGMENTS: 12,
  });
  if (model < 0)
    throw new Error(
      "This IFC file could not be read. It may be damaged or use an unsupported schema."
    );
  try {
    const lines = new Map<number, IfcLine | null>();
    const reader: IfcReader = {
      get(id) {
        if (!Number.isInteger(id)) return null;
        if (!lines.has(id)) {
          try {
            lines.set(id, api.GetLine(model, id, false));
          } catch {
            lines.set(id, null);
          }
        }
        return lines.get(id) ?? null;
      },
      ids(type) {
        const code = api.GetTypeCodeFromName(type);
        if (!code) return [];
        const ids = api.GetLineIDsWithType(model, code),
          out: number[] = [];
        try {
          for (let i = 0; i < ids.size(); i++) out.push(ids.get(i));
        } finally {
          (ids as unknown as { delete?: () => void }).delete?.();
        }
        return out;
      },
      typeName(line) {
        return api.GetNameFromTypeCode(line.type).toUpperCase();
      },
    };
    progress({ stage: "indexing", percent: 0 });
    const index = createIfcIndex(reader);
    const builder = new ImportBatchBuilder(),
      nodes: Record<string, string> = {};
    const matrix = new THREE.Matrix4(),
      normalMatrix = new THREE.Matrix3(),
      p = new THREE.Vector3(),
      n = new THREE.Vector3();
    let lastPercent = -1;
    let skippedGeometry = 0;
    api.StreamAllMeshes(
      model,
      (mesh, i, total) => {
        const key =
          index.keyFor(mesh.expressID) ??
          `ifc-ref:${importId}:${mesh.expressID}`;
        if (!index.keyFor(mesh.expressID))
          nodes[key] =
            text(reader.get(mesh.expressID)?.Name) ??
            "IFC reference geometry (not a tracked unit)";
        for (let j = 0; j < mesh.geometries.size(); j++) {
          const placed = mesh.geometries.get(j),
            geometry = api.GetGeometry(model, placed.geometryExpressID);
          try {
            const vertices = api.GetVertexArray(
              geometry.GetVertexData(),
              geometry.GetVertexDataSize()
            );
            const indices = api.GetIndexArray(
              geometry.GetIndexData(),
              geometry.GetIndexDataSize()
            );
            // A piece that tessellates to nothing, or whose triangles are damaged, is left out and counted.
            // Real exports carry a few of these; one of them must not fail the whole model.
            if (!indices.length || indices.length % 3) {
              skippedGeometry++;
              continue;
            }
            const positions = new Float32Array(indices.length * 3),
              normals = new Float32Array(indices.length * 3);
            matrix.fromArray(placed.flatTransformation);
            normalMatrix.getNormalMatrix(matrix);
            let sound = true;
            for (let k = 0; k < indices.length && sound; k++) {
              const v = indices[k] * 6;
              if (v + 5 >= vertices.length) {
                sound = false;
                break;
              }
              p.set(vertices[v], vertices[v + 1], vertices[v + 2])
                .applyMatrix4(matrix)
                .toArray(positions, k * 3);
              sound =
                Number.isFinite(p.x) &&
                Number.isFinite(p.y) &&
                Number.isFinite(p.z);
              n.set(vertices[v + 3], vertices[v + 4], vertices[v + 5])
                .applyMatrix3(normalMatrix)
                .normalize()
                .toArray(normals, k * 3);
            }
            if (!sound) {
              skippedGeometry++;
              continue;
            }
            builder.add(key, positions, normals, [
              placed.color.x,
              placed.color.y,
              placed.color.z,
              placed.color.w,
            ]);
          } finally {
            geometry.delete();
          }
        }
        const percent = Math.floor(((i + 1) / Math.max(1, total)) * 100);
        if (percent !== lastPercent) {
          progress({ stage: "indexing", percent });
          lastPercent = percent;
        }
      },
      true
    );
    const batches = builder.finish();
    if (!batches.length)
      throw new Error(
        "No renderable geometry was found in this IFC. The file may be damaged or contain only definitions."
      );
    for (const element of index.elements) {
      const box = builder.bounds.get(`ifc:${element.guid}`);
      if (box && !box.isEmpty()) {
        const c = box.getCenter(p);
        element.cx = c.x;
        element.cy = c.y;
        element.cz = c.z;
      }
    }
    const elements = index.elements.map(element =>
      importElementSchema.parse(element)
    );
    const application =
      reader
        .ids("IFCAPPLICATION")
        .map(id => text(reader.get(id)?.ApplicationFullName))
        .filter(Boolean)
        .join(", ")
        .slice(0, 200) || null;
    const author =
      reader
        .ids("IFCPERSON")
        .map(id => {
          const l = reader.get(id);
          return [text(l?.GivenName), text(l?.FamilyName)]
            .filter(Boolean)
            .join(" ");
        })
        .filter(Boolean)
        .slice(0, 4)
        .join(", ")
        .slice(0, 200) || null;
    const organization =
      reader
        .ids("IFCORGANIZATION")
        .map(id => text(reader.get(id)?.Name))
        .filter(Boolean)
        .slice(0, 3)
        .join(", ")
        .slice(0, 200) || null;
    return {
      batches,
      elements,
      nodes,
      pieceBounds: builder.pieceBounds(),
      skippedGeometry,
      meta: {
        schema: api.GetModelSchema(model),
        application,
        author,
        organization,
        description: null,
        lengthUnit:
          index.lengthToMetres != null
            ? `${index.lengthToMetres} m / source unit; meshes in metres`
            : "meshes in metres",
        originShift: [0, 0, 0],
        meshCount: builder.meshes,
        triangleCount: builder.triangles,
        assemblies: index.assemblies,
      },
    };
  } finally {
    api.CloseModel(model);
  }
}
