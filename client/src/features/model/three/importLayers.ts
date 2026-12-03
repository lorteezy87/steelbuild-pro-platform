import * as THREE from "three";
import { acceleratedRaycast, disposeBoundsTree, MeshBVH } from "three-mesh-bvh";
import {
  importTransformSchema,
  type ImportTransform,
} from "@shared/modelImport";
import type { ImportLayer } from "../imports/types";
import {
  cloneImportDisplay,
  disposeImportDisplay,
  meshMaterials,
} from "../imports/glbGeometry";
import { unpackGeometry, readBounds } from "./buildBatches";
import { keyAtFace, type FaceRange } from "./picking";

/** Same order as shared applyImportTransform: translation · Z rotation · scale · up-axis conversion. */
export function importMatrix(t: ImportTransform): THREE.Matrix4 {
  importTransformSchema.parse(t);
  return new THREE.Matrix4()
    .makeTranslation(t.dx, t.dy, t.dz)
    .multiply(
      new THREE.Matrix4().makeRotationZ((t.rotationDeg * Math.PI) / 180)
    )
    .multiply(new THREE.Matrix4().makeScale(t.scale, t.scale, t.scale))
    .multiply(
      t.upAxis === "y"
        ? new THREE.Matrix4().makeRotationX(Math.PI / 2)
        : new THREE.Matrix4()
    );
}
type Batch = {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  data: ImportLayer["parsed"]["batches"][number];
  base: [number, number, number, number];
  color: THREE.Color;
};
type Span = {
  batch: Batch;
  attribute: THREE.BufferAttribute;
  start: number;
  end: number;
  color: THREE.Color;
  alpha: number;
  r: number;
  g: number;
  b: number;
  a: number;
};
type Original = {
  key: string;
  materials: {
    material: THREE.Material;
    opacity: number;
    transparent: boolean;
    depthWrite: boolean;
    depthTest: boolean;
    color?: THREE.Color;
    emissive?: THREE.Color;
  }[];
};
type PaintTarget = { spans: Span[]; originals: Original[] };
const chosen = new THREE.Color("#f59e0b"),
  hovered = new THREE.Color("#b7c9d9");
export class ImportLayerScene {
  readonly group = new THREE.Group();
  readonly meshes: THREE.Mesh[] = [];
  private batches: Batch[] = [];
  private rangeByMesh = new Map<THREE.Object3D, FaceRange[]>();
  /** One-time key -> batch/vertex-span index; interaction updates never traverse all ranges. */
  private targets = new Map<string, PaintTarget>();
  private layer: ImportLayer;
  private selected = new Set<string>();
  private hover: string | null = null;
  private disposed = false;
  private styled = false;
  private display: THREE.Object3D | null = null;
  private original = new Map<THREE.Mesh, Original>();
  constructor(layer: ImportLayer) {
    this.layer = layer;
    try {
      for (const data of layer.parsed.batches) {
        const geometry = unpackGeometry(data);
        // Four-component vertex colour supplies alpha=0 for filtered units, without per-piece draw calls.
        const colors = new Float32Array((data.position.length / 3) * 4);
        geometry.setAttribute(
          "color",
          new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage)
        );
        const material = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          vertexColors: true,
          roughness: 0.65,
          metalness: 0.25,
          side: THREE.DoubleSide,
          alphaTest: 0.01,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.raycast = acceleratedRaycast;
        mesh.castShadow = mesh.receiveShadow = false;
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        this.group.add(mesh);
        this.meshes.push(mesh);
        this.rangeByMesh.set(mesh, data.ranges);
        const batch: Batch = {
          mesh,
          data,
          base: [...data.color],
          color: new THREE.Color().setRGB(
            data.color[0],
            data.color[1],
            data.color[2]
          ),
        };
        this.batches.push(batch);
        const attribute = geometry.getAttribute(
          "color"
        ) as THREE.BufferAttribute;
        let start = 0;
        for (const range of data.ranges) {
          const end = range.end * 3;
          this.target(range.key).spans.push({
            batch,
            attribute,
            start,
            end,
            color: batch.color,
            alpha: data.color[3],
            r: NaN,
            g: NaN,
            b: NaN,
            a: NaN,
          });
          start = end;
        }
      }
      if (layer.parsed.display) {
        this.display = cloneImportDisplay(layer.parsed.display);
        this.group.add(this.display);
        this.display.traverse(o => {
          if (!(o instanceof THREE.Mesh)) return;
          o.geometry.boundsTree = new MeshBVH(o.geometry, { indirect: true });
          o.raycast = acceleratedRaycast;
          o.castShadow = o.receiveShadow = false;
          const materials = meshMaterials(o).map(material => {
            const m = material as THREE.MeshStandardMaterial;
            return {
              material,
              opacity: m.opacity,
              transparent: m.transparent,
              depthWrite: m.depthWrite,
              depthTest: m.depthTest,
              color: m.color?.clone(),
              emissive: m.emissive?.clone(),
            };
          });
          const original = { key: o.userData.importKey as string, materials };
          this.original.set(o, original);
          this.target(original.key).originals.push(original);
          this.meshes.push(o);
        });
      }
      this.update(layer);
    } catch (e) {
      this.dispose();
      throw e;
    }
  }
  private target(key: string): PaintTarget {
    let target = this.targets.get(key);
    if (!target) {
      target = { spans: [], originals: [] };
      this.targets.set(key, target);
    }
    return target;
  }
  update(layer: ImportLayer) {
    let restyle =
      !this.styled ||
      this.layer.keys !== layer.keys ||
      this.layer.stageColors !== layer.stageColors ||
      this.layer.visible !== layer.visible;
    this.layer = layer;
    this.group.matrix.copy(importMatrix(layer.transform));
    this.group.matrixAutoUpdate = false;
    this.group.visible = layer.visible;
    this.group.updateMatrixWorld(true);
    for (const batch of this.batches) {
      if (batch.base.some((value, i) => value !== batch.data.color[i])) {
        batch.base = [...batch.data.color];
        batch.color.setRGB(batch.base[0], batch.base[1], batch.base[2]);
        restyle = true;
      }
      const m = batch.mesh.material;
      m.opacity = layer.opacity;
      const transparent = layer.opacity < 1 || layer.xray || batch.base[3] < 1;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.needsUpdate = true;
      }
      m.depthTest = !layer.xray;
      m.depthWrite = !transparent;
      batch.mesh.renderOrder = layer.xray ? 5 : 0;
    }
    for (const [mesh, original] of this.original) {
      mesh.renderOrder = layer.xray ? 5 : 0;
      for (const base of original.materials) {
        const m = base.material;
        m.opacity = base.opacity * layer.opacity;
        const transparent = base.transparent || layer.opacity < 1 || layer.xray;
        if (m.transparent !== transparent) {
          m.transparent = transparent;
          m.needsUpdate = true;
        }
        m.depthTest = layer.xray ? false : base.depthTest;
        m.depthWrite = transparent ? false : base.depthWrite;
      }
    }
    if (restyle) {
      // Cache base/stage colours and filter alpha; hover/selection reuse these without lookups/allocations.
      for (const [key, target] of this.targets) {
        const stage = layer.stageColors?.get(key),
          color = stage ? new THREE.Color(stage) : null;
        const visible = !layer.keys || layer.keys.has(key);
        for (const span of target.spans) {
          span.color = color ?? span.batch.color;
          span.alpha = visible ? span.batch.base[3] : 0;
        }
      }
      this.paintKeys(this.targets.keys());
      this.styled = true;
    }
  }
  setSelected(keys: readonly string[], hover: string | null = this.hover) {
    const selected = new Set(keys),
      changed = new Set<string>();
    for (const key of this.selected) if (!selected.has(key)) changed.add(key);
    for (const key of selected) if (!this.selected.has(key)) changed.add(key);
    this.selected = selected;
    if (hover !== this.hover) {
      if (this.hover) changed.add(this.hover);
      if (hover) changed.add(hover);
      this.hover = hover;
    }
    this.paintKeys(changed);
  }
  setHover(key: string | null) {
    if (key === this.hover) return;
    const previous = this.hover;
    this.hover = key;
    this.paintKeys(
      previous ? (key ? [previous, key] : [previous]) : key ? [key] : []
    );
  }
  private paintKeys(keys: Iterable<string>) {
    const changed = new Set<THREE.BufferAttribute>();
    for (const key of keys) this.paintKey(key, changed);
    changed.forEach(attribute => {
      attribute.needsUpdate = true;
    });
  }
  private paintKey(key: string, changed: Set<THREE.BufferAttribute>) {
    const target = this.targets.get(key);
    if (!target) return;
    const tint = this.selected.has(key)
      ? chosen
      : this.hover === key
        ? hovered
        : null;
    for (const span of target.spans) {
      const color = tint ?? span.color,
        { attribute, start, end, alpha } = span;
      if (
        span.r === color.r &&
        span.g === color.g &&
        span.b === color.b &&
        span.a === alpha
      )
        continue;
      for (let v = start; v < end; v++)
        attribute.setXYZW(v, color.r, color.g, color.b, alpha);
      attribute.addUpdateRange(start * 4, (end - start) * 4);
      span.r = color.r;
      span.g = color.g;
      span.b = color.b;
      span.a = alpha;
      changed.add(attribute);
    }
    for (const original of target.originals) {
      for (const base of original.materials) {
        const m = base.material as THREE.MeshStandardMaterial;
        if (base.emissive) {
          m.emissive.copy(tint ?? base.emissive);
          if (tint) m.emissive.multiplyScalar(0.3);
        } else if (base.color) m.color.copy(tint ?? base.color);
      }
    }
  }
  /** Filtered / hidden fragments must never steal a pick from the drawing model. */
  keyAtHit(hit: THREE.Intersection): string | null {
    if (!this.group.visible || hit.faceIndex == null) return null;
    for (
      let object: THREE.Object3D | null = hit.object;
      object;
      object = object.parent
    )
      if (!object.visible) return null;
    const ranges = this.rangeByMesh.get(hit.object);
    const key = ranges
      ? keyAtFace(ranges, hit.faceIndex)
      : (this.original.get(hit.object as THREE.Mesh)?.key ?? null);
    return key && (!this.layer.keys || this.layer.keys.has(key)) ? key : null;
  }
  bounds() {
    const out = new THREE.Box3();
    if (this.group.visible)
      for (const [key, bounds] of this.layer.parsed.pieceBounds)
        if (!this.layer.keys || this.layer.keys.has(key))
          out.union(readBounds(bounds).applyMatrix4(this.group.matrix));
    return out;
  }
  pieceBounds(): [string, THREE.Box3][] {
    return this.group.visible
      ? this.layer.parsed.pieceBounds
          .filter(([key]) => !this.layer.keys || this.layer.keys.has(key))
          .map(([key, bounds]) => [
            key,
            readBounds(bounds).applyMatrix4(this.group.matrix),
          ])
      : [];
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const { mesh } of this.batches) {
      disposeBoundsTree.call(mesh.geometry);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    if (this.display) disposeImportDisplay(this.display, false); // Cache owns shared image data, not scene texture objects.
    this.display = null;
    this.original.clear();
    this.targets.clear();
    this.group.removeFromParent();
    this.group.clear();
    this.meshes.length = 0;
    this.batches = [];
    this.rangeByMesh.clear();
  }
}

/** Reconciles import resources without rebuilding the drawing scene or resetting its camera. */
export class ImportLayers {
  readonly root = new THREE.Group();
  private layers = new Map<
    number,
    { parsed: ImportLayer["parsed"]; scene: ImportLayerScene }
  >();
  private layerByMesh = new Map<THREE.Object3D, ImportLayerScene>();
  private selected: string[] = [];
  private hover: string | null = null;
  set(layers: readonly ImportLayer[]) {
    const ids = new Set(layers.map(l => l.id));
    const removeScene = (scene: ImportLayerScene) => {
      scene.meshes.forEach(mesh => this.layerByMesh.delete(mesh));
      scene.dispose();
    };
    for (const [id, item] of this.layers)
      if (!ids.has(id)) {
        removeScene(item.scene);
        this.layers.delete(id);
      }
    for (const layer of layers) {
      let existing = this.layers.get(layer.id);
      if (existing?.parsed !== layer.parsed) {
        if (existing) removeScene(existing.scene);
        const scene = new ImportLayerScene(layer);
        scene.meshes.forEach(mesh => this.layerByMesh.set(mesh, scene));
        this.root.add(scene.group);
        existing = { parsed: layer.parsed, scene };
        this.layers.set(layer.id, existing);
      } else existing.scene.update(layer);
      existing.scene.setSelected(this.selected, this.hover);
    }
    this.root.updateMatrixWorld(true);
  }
  setSelected(keys: string[]) {
    this.selected = keys;
    this.layers.forEach(l => l.scene.setSelected(keys));
  }
  setHover(key: string | null) {
    this.hover = key;
    this.layers.forEach(l => l.scene.setHover(key));
  }
  get meshes() {
    return [...this.layers.values()].flatMap(l =>
      l.scene.group.visible ? l.scene.meshes : []
    );
  }
  /** Unlike opaque batches, filtered imported geometry may require the next hit in the same batch. */
  pick(raycaster: THREE.Raycaster): { key: string; distance: number } | null {
    const nearest = this.visibleHit(raycaster);
    return nearest
      ? { key: nearest.key, distance: nearest.hit.distance }
      : null;
  }
  /**
   * The nearest hit on geometry that is actually shown: hidden layers, hidden parts and pieces
   * filtered out of a layer are passed through. Used by picking and by measuring.
   */
  visibleHit(
    raycaster: THREE.Raycaster
  ): { key: string; hit: THREE.Intersection } | null {
    const original = raycaster.firstHitOnly;
    raycaster.firstHitOnly = true;
    try {
      let nearest: { key: string; hit: THREE.Intersection } | null = null;
      for (const first of raycaster.intersectObjects(this.meshes, false)) {
        if (nearest && first.distance >= nearest.hit.distance) break;
        const scene = this.layerByMesh.get(first.object);
        if (!scene) continue;
        const key = scene.keyAtHit(first);
        if (key) {
          nearest = { key, hit: first };
          break;
        }
        // Only this occluded/filtered batch needs all hits. Opaque drawing-model raycasting is untouched.
        raycaster.firstHitOnly = false;
        try {
          for (const hit of raycaster.intersectObject(first.object, false)) {
            if (nearest && hit.distance >= nearest.hit.distance) break;
            const deeperKey = scene.keyAtHit(hit);
            if (deeperKey) {
              nearest = { key: deeperKey, hit };
              break;
            }
          }
        } finally {
          raycaster.firstHitOnly = true;
        }
      }
      return nearest;
    } finally {
      raycaster.firstHitOnly = original;
    }
  }
  bounds() {
    const bounds = new THREE.Box3();
    this.layers.forEach(l => bounds.union(l.scene.bounds()));
    return bounds;
  }
  pieceBounds() {
    return [...this.layers.values()].flatMap(l => l.scene.pieceBounds());
  }
  dispose() {
    this.layers.forEach(l => l.scene.dispose());
    this.layers.clear();
    this.layerByMesh.clear();
    this.root.clear();
  }
}
