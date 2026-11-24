import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  buildGlbImport,
  cloneImportDisplay,
  disposeImportDisplay,
  freezeGlbBindPose,
  needsOriginalGlbAppearance,
} from "./glbGeometry";
import { ImportLayers } from "../three/importLayers";
import { defaultImportTransform } from "@shared/modelImport";
function rootWithMesh(material: THREE.Material, colored = false) {
  const geometry = new THREE.BoxGeometry(2, 2, 2);
  if (colored)
    geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(
        new Float32Array(geometry.getAttribute("position").count * 3).fill(0.5),
        3
      )
    );
  const root = new THREE.Group(),
    mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Site mesh";
  mesh.position.set(4, 5, 6);
  root.add(mesh);
  return { root, mesh, geometry };
}
describe("GLB appearance and static scene", () => {
  it("keeps meshes, UVs, maps and complete PBR materials when textured", async () => {
    const texture = new THREE.DataTexture(
        new Uint8Array([255, 0, 0, 255]),
        1,
        1
      ),
      mat = new THREE.MeshStandardMaterial({
        map: texture,
        metalness: 0.8,
        roughness: 0.2,
        opacity: 0.6,
        transparent: true,
      });
    const { root, mesh, geometry } = rootWithMesh(mat),
      result = await buildGlbImport(root, 7);
    expect(result.display).toBe(root);
    expect(result.batches).toEqual([]);
    expect(mesh.geometry).toBe(geometry);
    expect(mesh.material).toBe(mat);
    expect(mat.map).toBe(texture);
    expect(mesh.geometry.hasAttribute("uv")).toBe(true);
    expect(result.nodes).toEqual({ "glb:7:0": "Site mesh" });
    expect(result.pieceBounds).toEqual([
      ["glb:7:0", { min: [3, 4, 5], max: [5, 6, 7] }],
    ]);
    const imports = new ImportLayers();
    imports.set([
      {
        id: 7,
        name: "Site",
        parsed: result,
        transform: { ...defaultImportTransform(), scale: 1, upAxis: "z" },
        visible: true,
        opacity: 0.5,
        xray: true,
      },
    ]);
    const shown = imports.meshes[0],
      shownMat = shown.material as THREE.MeshStandardMaterial;
    expect(shown.geometry).not.toBe(geometry);
    expect(shownMat).not.toBe(mat);
    expect(shownMat.map).not.toBe(texture);
    expect(shownMat.map?.image).toBe(texture.image);
    expect(shownMat.metalness).toBe(0.8);
    expect(shownMat.roughness).toBe(0.2);
    expect(shownMat.opacity).toBe(0.3);
    expect(shownMat.depthTest).toBe(false);
    expect(
      imports.pick(
        new THREE.Raycaster(
          new THREE.Vector3(4, 5, 10),
          new THREE.Vector3(0, 0, -1)
        )
      )?.key
    ).toBe("glb:7:0");
    imports.setSelected(["glb:7:0"]);
    imports.setSelected([]);
    expect(shownMat.color.equals(mat.color)).toBe(true);
    const gd = vi.fn(),
      md = vi.fn(),
      td = vi.fn(),
      sourceDisposed = vi.fn();
    shown.geometry.addEventListener("dispose", gd);
    shownMat.addEventListener("dispose", md);
    shownMat.map!.addEventListener("dispose", td);
    texture.addEventListener("dispose", sourceDisposed);
    imports.set([]);
    imports.dispose();
    expect(gd).toHaveBeenCalledTimes(1);
    expect(md).toHaveBeenCalledTimes(1);
    expect(td).toHaveBeenCalledTimes(1);
    expect(sourceDisposed).not.toHaveBeenCalled();
    disposeImportDisplay(root);
    expect(sourceDisposed).toHaveBeenCalledTimes(1);
  });
  it("retains vertex colours rather than replacing them with a uniform material colour", async () => {
    const { root, mesh } = rootWithMesh(
      new THREE.MeshStandardMaterial({ vertexColors: true }),
      true
    );
    expect(needsOriginalGlbAppearance(root)).toBe(true);
    const result = await buildGlbImport(root, 2);
    expect(result.display).toBe(root);
    expect(mesh.geometry.getAttribute("color").getX(0)).toBe(0.5);
    disposeImportDisplay(root);
  });
  it("still batches simple untextured GLBs by colour", async () => {
    const { root } = rootWithMesh(
      new THREE.MeshStandardMaterial({ color: "red" })
    );
    const result = await buildGlbImport(root, 3);
    expect(result.display).toBeUndefined();
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0].color.slice(0, 3)).toEqual([1, 0, 0]);
    expect(result.meta.triangleCount).toBe(12);
    disposeImportDisplay(root);
  });
  it("shares cloned geometry/textures but not tintable materials and retains texture transforms/colour space", () => {
    const texture = new THREE.Texture();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.repeat.set(2, 3);
    const { root, mesh } = rootWithMesh(
      new THREE.MeshStandardMaterial({ map: texture })
    );
    root.add(new THREE.Mesh(mesh.geometry, mesh.material));
    const copy = cloneImportDisplay(root),
      first = copy.children[0] as THREE.Mesh,
      second = copy.children[1] as THREE.Mesh,
      material = first.material as THREE.MeshStandardMaterial;
    expect(first.geometry).toBe(second.geometry);
    expect(first.material).not.toBe(second.material);
    expect(material.map).toBe(
      (second.material as THREE.MeshStandardMaterial).map
    );
    expect(material.map?.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(material.map?.repeat.toArray()).toEqual([2, 3]);
    disposeImportDisplay(copy, false);
    disposeImportDisplay(root);
  });
  it.each([false, true])(
    "highlights and hovers shared-material nodes independently (vertex colours=%s), disposes each clone once",
    async colored => {
      const texture = new THREE.DataTexture(
        new Uint8Array([255, 0, 0, 255]),
        1,
        1
      );
      const source = new THREE.MeshStandardMaterial({
        map: texture,
        emissive: "#102030",
        vertexColors: colored,
      });
      const { root, mesh } = rootWithMesh(source, colored);
      root.add(new THREE.Mesh(mesh.geometry, source));
      const parsed = await buildGlbImport(root, 77),
        imports = new ImportLayers();
      imports.set([
        {
          id: 77,
          name: "Shared materials",
          parsed,
          transform: { ...defaultImportTransform(), scale: 1, upAxis: "z" },
          visible: true,
          opacity: 1,
          xray: false,
        },
      ]);
      const [a, b] = imports.meshes.map(
        mesh => mesh.material as THREE.MeshStandardMaterial
      );
      const orange = new THREE.Color("#f59e0b").multiplyScalar(0.3),
        hover = new THREE.Color("#b7c9d9").multiplyScalar(0.3);
      expect(a).not.toBe(b);
      expect(a.map).toBe(b.map);
      expect(imports.meshes[0].geometry).toBe(imports.meshes[1].geometry);
      imports.setSelected(["glb:77:0"]);
      expect(a.emissive.equals(orange)).toBe(true);
      expect(b.emissive.equals(source.emissive)).toBe(true);
      imports.setHover("glb:77:1");
      expect(a.emissive.equals(orange)).toBe(true);
      expect(b.emissive.equals(hover)).toBe(true);
      imports.setSelected(["glb:77:1"]);
      expect(a.emissive.equals(source.emissive)).toBe(true);
      expect(b.emissive.equals(orange)).toBe(true);
      imports.setHover("glb:77:0");
      expect(a.emissive.equals(hover)).toBe(true);
      expect(b.emissive.equals(orange)).toBe(true);
      imports.setHover(null);
      imports.setSelected([]);
      expect(a.emissive.equals(source.emissive)).toBe(true);
      expect(b.emissive.equals(source.emissive)).toBe(true);
      const ad = vi.fn(),
        bd = vi.fn(),
        td = vi.fn(),
        gd = vi.fn(),
        sd = vi.fn(),
        st = vi.fn();
      a.addEventListener("dispose", ad);
      b.addEventListener("dispose", bd);
      a.map!.addEventListener("dispose", td);
      imports.meshes[0].geometry.addEventListener("dispose", gd);
      source.addEventListener("dispose", sd);
      texture.addEventListener("dispose", st);
      imports.set([]);
      imports.dispose();
      imports.dispose();
      for (const disposed of [ad, bd, td, gd])
        expect(disposed).toHaveBeenCalledTimes(1);
      expect(sd).not.toHaveBeenCalled();
      expect(st).not.toHaveBeenCalled();
      expect(source.emissive.getHexString()).toBe("102030");
      disposeImportDisplay(root);
      expect(sd).toHaveBeenCalledTimes(1);
      expect(st).toHaveBeenCalledTimes(1);
    }
  );
  it("bakes skinning in bind pose into static meshes without an animation loop", () => {
    const root = new THREE.Group(),
      geometry = new THREE.BoxGeometry(),
      count = geometry.getAttribute("position").count;
    geometry.setAttribute(
      "skinIndex",
      new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4)
    );
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) weights[i * 4] = 1;
    geometry.setAttribute(
      "skinWeight",
      new THREE.Float32BufferAttribute(weights, 4)
    );
    const skin = new THREE.SkinnedMesh(
        geometry,
        new THREE.MeshStandardMaterial()
      ),
      bone = new THREE.Bone();
    root.add(skin);
    skin.add(bone);
    skin.bind(new THREE.Skeleton([bone]));
    skin.name = "Animated steel";
    bone.position.x = 10;
    root.updateMatrixWorld(true);
    skin.skeleton.update();
    freezeGlbBindPose(root);
    const meshes: THREE.Mesh[] = [];
    root.traverse(o => {
      if (o instanceof THREE.Mesh) meshes.push(o);
    });
    expect(meshes).toHaveLength(1);
    expect(meshes[0]).not.toBeInstanceOf(THREE.SkinnedMesh);
    expect(meshes[0].name).toBe("Animated steel");
    expect(meshes[0].geometry.hasAttribute("skinWeight")).toBe(false);
    expect(meshes[0].geometry.getAttribute("position").getX(0)).toBeCloseTo(
      0.5
    );
    disposeImportDisplay(root);
  });
  it("rejects cancelled loads before retaining display resources", async () => {
    const { root } = rootWithMesh(new THREE.MeshStandardMaterial()),
      controller = new AbortController();
    controller.abort();
    await expect(
      buildGlbImport(root, 1, controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    disposeImportDisplay(root);
  });
});
