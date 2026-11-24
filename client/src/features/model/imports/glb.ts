import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import decoderJs from "three/addons/libs/draco/gltf/draco_decoder.js?url";
import decoderWasm from "three/addons/libs/draco/gltf/draco_decoder.wasm?url";
import decoderWrapper from "three/addons/libs/draco/gltf/draco_wasm_wrapper.js?url";
import { detectImportFormat } from "@shared/modelImport";
import { buildGlbImport, disposeImportDisplay } from "./glbGeometry";
import type { ParsedImport } from "./types";

export async function parseGlb(
  file: Blob,
  importId: number,
  signal?: AbortSignal
): Promise<ParsedImport> {
  const data = await file.arrayBuffer();
  if (signal?.aborted)
    throw new DOMException("Loading cancelled", "AbortError");
  if (
    detectImportFormat(
      new Uint8Array(data, 0, Math.min(data.byteLength, 65536))
    )?.format !== "glb"
  )
    throw new Error(
      "Wrong or damaged GLB file. A glTF 2.0 binary is required."
    );
  if (new DataView(data).getUint32(8, true) !== data.byteLength)
    throw new Error(
      "Damaged GLB: the declared file length does not match the file."
    );
  const manager = new THREE.LoadingManager();
  const decoders: Record<string, string> = {
    "draco_decoder.js": decoderJs,
    "draco_decoder.wasm": decoderWasm,
    "draco_wasm_wrapper.js": decoderWrapper,
  };
  manager.setURLModifier(url => {
    if (url.startsWith("/__local_draco__/"))
      return decoders[url.split("/").pop()!] ?? url;
    if (url.startsWith("blob:") || url.startsWith("data:")) return url;
    throw new Error(
      "GLB references an external resource. Export a self-contained binary model (textures and geometry embedded)."
    );
  });
  const draco = new DRACOLoader(manager).setDecoderPath("/__local_draco__/");
  const loader = new GLTFLoader(manager).setDRACOLoader(draco);
  let root: THREE.Object3D | null = null,
    retained = false;
  try {
    const gltf = await loader.parseAsync(data, "");
    root = gltf.scene;
    const result = await buildGlbImport(root, importId, signal);
    result.meta.application = gltf.asset.generator ?? null;
    retained = !!result.display;
    return result;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error(
      e instanceof Error
        ? e.message
        : "This GLB could not be read. It may be damaged."
    );
  } finally {
    draco.dispose();
    if (root && !retained) disposeImportDisplay(root);
  }
}
