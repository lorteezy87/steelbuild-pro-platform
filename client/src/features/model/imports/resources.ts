import type * as THREE from "three";
/** Resource cleanup without importing Three/BVH into the application's main bundle. */
export function disposeImportDisplay(root: THREE.Object3D, closeImages = true) {
  const geometries = new Set<THREE.BufferGeometry>(),
    materials = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>(),
    images = new Set<unknown>();
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    for (const m of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]) {
      materials.add(m);
      Object.values(m).forEach(v => {
        if ((v as THREE.Texture | null)?.isTexture)
          textures.add(v as THREE.Texture);
      });
    }
  });
  geometries.forEach(g => {
    g.boundsTree = undefined;
    g.dispose();
  });
  materials.forEach(m => m.dispose());
  textures.forEach(t => {
    images.add(t.image);
    t.dispose();
  });
  if (closeImages)
    images.forEach(image => {
      if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap)
        image.close();
    });
}
