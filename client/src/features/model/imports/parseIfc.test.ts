import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import type { IfcAPI as IfcApiType } from "web-ifc";
import { parseIfc } from "./parseIfc";
import { createIfcIndex, type IfcReader } from "./ifcIndex";
import { ImportLayers } from "../three/importLayers";
import * as THREE from "three";
import { defaultImportTransform, METRES_TO_FEET } from "@shared/modelImport";
const require = createRequire(import.meta.url);
// require resolves the real node_modules/web-ifc/web-ifc-api-node.js (no parser mock).
const { IfcAPI, LogLevel } = require("web-ifc") as typeof import("web-ifc");
const bytes = new Uint8Array(
  readFileSync(new URL("./__fixtures__/shipping-assembly.ifc", import.meta.url))
);
let api: IfcApiType;
beforeAll(async () => {
  api = new IfcAPI();
  api.SetWasmPath(dirname(require.resolve("web-ifc")) + "/", true);
  await api.Init(undefined, true);
  api.SetLogLevel(LogLevel.LOG_LEVEL_ERROR);
}, 30000);
afterAll(() => api?.Dispose());
describe("real IFC4 parser proof", () => {
  it("reads GlobalIds, assembly mark/Tag/Name, recorded pounds, inherited storey/profile/material and geometry", () => {
    const progress = vi.fn(),
      parsed = parseIfc(api, bytes, 41, progress);
    expect(parsed.meta).toMatchObject({
      schema: "IFC4",
      application: "B2 parser fixture",
      assemblies: 1,
      meshCount: 3,
    });
    expect(parsed.meta.triangleCount).toBeGreaterThan(0);
    expect(parsed.elements).toHaveLength(1);
    const el = parsed.elements[0];
    expect(el).toMatchObject({
      guid: "0000000000000000000001",
      ifcType: "IFCELEMENTASSEMBLY",
      name: "Shipping assembly",
      pieceMark: "A-20",
      storey: "Level 2",
      profile: "W12X26",
      material: "A992",
    });
    expect(el.weightLb).toBeCloseTo(220.462262185);
    expect(el.lengthFt).toBeCloseTo(3 * METRES_TO_FEET);
    expect(
      [el.cx, el.cy, el.cz].every(v => v != null && Number.isFinite(v))
    ).toBe(true);
    expect(
      parsed.batches.some(
        b =>
          b.bvh &&
          b.position.length > 0 &&
          b.normal.length === b.position.length
      )
    ).toBe(true);
    expect(
      parsed.batches
        .flatMap(b => b.ranges)
        .filter(r => r.key === `ifc:${el.guid}`)
    ).toHaveLength(2);
    expect(parsed.nodes).toEqual({ "ifc-ref:41:103": "Reference wall" });
    expect(progress).toHaveBeenLastCalledWith({
      stage: "indexing",
      percent: 100,
    });
  });
  it("maps both beam GlobalIds to the outer shipping assembly and retains stable tracking across imports", () => {
    const model = api.OpenModel(bytes);
    try {
      const reader: IfcReader = {
        get: id => api.GetLine(model, id, false),
        typeName: l => api.GetNameFromTypeCode(l.type),
        ids: type => {
          const vector = api.GetLineIDsWithType(
            model,
            api.GetTypeCodeFromName(type)
          );
          try {
            return Array.from({ length: vector.size() }, (_, i) =>
              vector.get(i)
            );
          } finally {
            (vector as unknown as { delete?: () => void }).delete?.();
          }
        },
      };
      expect(reader.get(101)?.GlobalId.value).toBe("0000000000000000000002");
      expect(reader.get(102)?.GlobalId.value).toBe("0000000000000000000003");
      expect(reader.get(100)?.Tag.value).toBe("TAG-A");
      const index = createIfcIndex(reader);
      expect(index.keyFor(101)).toBe("ifc:0000000000000000000001");
      expect(index.keyFor(102)).toBe(index.keyFor(101));
      expect(index.keyFor(103)).toBeNull();
    } finally {
      api.CloseModel(model);
    }
    const a = parseIfc(api, bytes, 41, () => {}),
      b = parseIfc(api, bytes, 42, () => {});
    expect(a.elements[0].guid).toBe(b.elements[0].guid);
    expect(Object.keys(a.nodes)).not.toEqual(Object.keys(b.nodes));
    expect(a.pieceBounds.map(([key]) => key)).toContain("ifc-ref:41:103");
    expect(b.pieceBounds.map(([key]) => key)).toContain("ifc-ref:42:103");
  });
  it("restores worker-built BVHs and picks actual fixture beam geometry as its assembly", () => {
    const parsed = parseIfc(api, bytes, 41, () => {}),
      imports = new ImportLayers();
    try {
      imports.set([
        {
          id: 41,
          name: "Fixture",
          parsed,
          transform: { ...defaultImportTransform(), scale: 1, upAxis: "z" },
          visible: true,
          opacity: 1,
          xray: false,
        },
      ]);
      const box = parsed.pieceBounds.find(([key]) =>
          key.startsWith("ifc:")
        )![1],
        z = (box.min[2] + box.max[2]) / 2;
      const ray = new THREE.Raycaster(
        new THREE.Vector3(-2, 0, z),
        new THREE.Vector3(1, 0, 0)
      );
      expect(imports.pick(ray)?.key).toBe("ifc:0000000000000000000001");
    } finally {
      imports.dispose();
    }
  });
  it("rejects wrong formats and unsupported schemas before opening WASM models", () => {
    expect(() =>
      parseIfc(api, new TextEncoder().encode("not an IFC"), 1, () => {})
    ).toThrow(/Wrong/);
    expect(() =>
      parseIfc(
        api,
        new TextEncoder().encode(
          "ISO-10303-21; HEADER; FILE_SCHEMA(('IFC5'));"
        ),
        1,
        () => {}
      )
    ).toThrow(/unsupported/);
  });
});
