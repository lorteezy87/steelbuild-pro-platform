import * as THREE from "three";
import { ImportBatchBuilder } from "./batches";
import type { ParsedImport } from "./types";
export { disposeImportDisplay } from "./resources";

export const meshMaterials = (mesh: THREE.Mesh) =>
  Array.isArray(mesh.material) ? mesh.material : [mesh.material];
/** Scene-owned resources: cache originals stay intact when a viewer is rebuilt or closed. */
export function cloneImportDisplay(root: THREE.Object3D): THREE.Object3D {
  const clone = root.clone(true),
    geometries = new Map<THREE.BufferGeometry, THREE.BufferGeometry>(),
    textures = new Map<THREE.Texture, THREE.Texture>();
  clone.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    if (!geometries.has(o.geometry))
      geometries.set(o.geometry, o.geometry.clone());
    o.geometry = geometries.get(o.geometry)!;
    // Tint is per mesh. Reuse repeated material slots only within this mesh, never across nodes.
    const materials = new Map<THREE.Material, THREE.Material>();
    const copy = (source: THREE.Material) => {
      if (!materials.has(source)) {
        const m = source.clone();
        for (const [key, value] of Object.entries(source))
          if (value instanceof THREE.Texture) {
            if (!textures.has(value)) {
              const t = value.clone();
              t.needsUpdate = true;
              textures.set(value, t);
            }
            (m as unknown as Record<string, unknown>)[key] =
              textures.get(value)!;
          }
        materials.set(source, m);
      }
      return materials.get(source)!;
    };
    o.material = Array.isArray(o.material)
      ? o.material.map(copy)
      : copy(o.material);
  });
  return clone;
}
export function needsOriginalGlbAppearance(root: THREE.Object3D): boolean {
  let preserve = false;
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    if (
      o.geometry.hasAttribute("color") ||
      meshMaterials(o).some(m =>
        Object.values(m).some(v => v instanceof THREE.Texture)
      )
    )
      preserve = true;
  });
  return preserve;
}
/** Bake skinned vertices once in the skeleton bind pose, then use ordinary static meshes (no animation/rAF). */
export function freezeGlbBindPose(root: THREE.Object3D) {
  const skinned: THREE.SkinnedMesh[] = [];
  root.traverse(o => {
    if (o instanceof THREE.SkinnedMesh) {
      o.skeleton.pose();
      skinned.push(o);
    }
  });
  root.updateMatrixWorld(true);
  for (const mesh of skinned) {
    mesh.skeleton.update();
    const source = mesh.geometry,
      geometry = source.clone(),
      position = geometry.getAttribute("position"),
      p = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      mesh.applyBoneTransform(i, p);
      position.setXYZ(i, p.x, p.y, p.z);
    }
    geometry.deleteAttribute("skinIndex");
    geometry.deleteAttribute("skinWeight");
    geometry.computeVertexNormals();
    const staticMesh = new THREE.Mesh(geometry, mesh.material);
    staticMesh.name = mesh.name;
    staticMesh.userData = { ...mesh.userData };
    staticMesh.visible = mesh.visible;
    staticMesh.position.copy(mesh.position);
    staticMesh.quaternion.copy(mesh.quaternion);
    staticMesh.scale.copy(mesh.scale);
    staticMesh.matrix.copy(mesh.matrix);
    staticMesh.matrixAutoUpdate = mesh.matrixAutoUpdate;
    staticMesh.add(...mesh.children);
    mesh.parent?.add(staticMesh);
    mesh.removeFromParent();
    // Other unskinned nodes can share the original geometry. Dispose it only if now unreferenced.
    let used = false;
    root.traverse(o => {
      if (o instanceof THREE.Mesh && o.geometry === source) used = true;
    });
    if (!used) source.dispose();
  }
  root.updateMatrixWorld(true);
}
/** Pure geometry core; GLTFLoader/Draco/WASM stay in the separate lazy loader module. */
export async function buildGlbImport(
  root: THREE.Object3D,
  importId: number,
  signal?: AbortSignal
): Promise<ParsedImport> {
  freezeGlbBindPose(root);
  const meshes: THREE.Mesh[] = [];
  root.traverse(o => {
    if (o instanceof THREE.Mesh && o.geometry.hasAttribute("position"))
      meshes.push(o);
  });
  if (!meshes.length)
    throw new Error("No triangle meshes were found in this GLB file.");
  const preserve = needsOriginalGlbAppearance(root),
    builder = new ImportBatchBuilder(),
    nodes: Record<string, string> = {};
  const pieceBounds: ParsedImport["pieceBounds"] = [];
  let triangles = 0;
  for (let i = 0; i < meshes.length; i++) {
    if (signal?.aborted)
      throw new DOMException("Loading cancelled", "AbortError");
    const mesh = meshes[i],
      key = `glb:${importId}:${i}`;
    nodes[key] = mesh.name || mesh.parent?.name || "Unnamed GLB node";
    mesh.userData.importKey = key;
    triangles +=
      (mesh.geometry.index?.count ??
        mesh.geometry.getAttribute("position").count) / 3;
    if (preserve) {
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry
        .boundingBox!.clone()
        .applyMatrix4(mesh.matrixWorld);
      pieceBounds.push([
        key,
        { min: box.min.toArray(), max: box.max.toArray() },
      ]);
    } else {
      const geometry = mesh.geometry.index
        ? mesh.geometry.toNonIndexed()
        : mesh.geometry.clone();
      try {
        geometry.applyMatrix4(mesh.matrixWorld);
        if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
        const positions = geometry.getAttribute("position"),
          normals = geometry.getAttribute("normal");
        const groups = geometry.groups.length
          ? geometry.groups
          : [{ start: 0, count: positions.count, materialIndex: 0 }];
        for (const group of groups) {
          const mat = (
            Array.isArray(mesh.material)
              ? mesh.material[group.materialIndex ?? 0]
              : mesh.material
          ) as THREE.MeshStandardMaterial;
          const color = mat?.color ?? new THREE.Color(0x8b959f),
            count = Math.min(group.count, positions.count - group.start);
          const p = new Float32Array(count * 3),
            n = new Float32Array(count * 3);
          for (let j = 0; j < count; j++) {
            p[j * 3] = positions.getX(group.start + j);
            p[j * 3 + 1] = positions.getY(group.start + j);
            p[j * 3 + 2] = positions.getZ(group.start + j);
            n[j * 3] = normals.getX(group.start + j);
            n[j * 3 + 1] = normals.getY(group.start + j);
            n[j * 3 + 2] = normals.getZ(group.start + j);
          }
          builder.add(key, p, n, [
            color.r,
            color.g,
            color.b,
            mat?.opacity ?? 1,
          ]);
        }
      } finally {
        geometry.dispose();
      }
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (signal?.aborted)
    throw new DOMException("Loading cancelled", "AbortError");
  return {
    batches: preserve ? [] : builder.finish(),
    ...(preserve ? { display: root } : {}),
    elements: [],
    nodes,
    pieceBounds: preserve ? pieceBounds : builder.pieceBounds(),
    meta: {
      schema: "glTF 2.0",
      application: null,
      author: null,
      organization: null,
      description: "Visual reference only; static bind pose, no animation",
      lengthUnit: "metres",
      originShift: [0, 0, 0],
      meshCount: meshes.length,
      triangleCount: triangles,
      assemblies: 0,
    },
  };
}
