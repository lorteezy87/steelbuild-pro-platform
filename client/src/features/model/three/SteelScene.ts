import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { acceleratedRaycast, disposeBoundsTree } from "three-mesh-bvh";
import { SEL_COLOR, TONES, type Model, type Tone } from "../space";
import {
  buildBatches,
  unpackGeometry,
  readBounds,
  type BuildResult,
} from "./buildBatches";
import {
  freezeTransform,
  indexMemberRanges,
  overlayGeometries,
  type MemberRange,
} from "./overlays";
import { sequenceColor, type ColorBy } from "./types";
import { keyAtFace, type FaceRange } from "./picking";
import { ImportLayers } from "./importLayers";
import { EdgeMaterial } from "./edgeMaterial";
import { isFeatureEdge, type EdgeTest } from "./measure";
import type { ImportLayer } from "../imports/types";

type SteelBucket = {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  tone: Tone;
  sequence: string;
  ranges: FaceRange[];
};
/** Resolve modern CSS colors (including oklch) through canvas, which three.Color cannot parse. */
export function themeColor(token: string, fallback: string): THREE.Color {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  if (!value) return new THREE.Color(fallback);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.Color(fallback);
  ctx.fillStyle = fallback;
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(
    r / 255,
    g / 255,
    b / 255,
    THREE.SRGBColorSpace
  );
}

function grain(seed: number) {
  const side = 128,
    pixels = new Uint8Array(side * side * 4);
  let state = seed;
  for (let i = 0; i < pixels.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    const v = 110 + ((state >>> 24) % 55);
    pixels[i] = pixels[i + 1] = pixels[i + 2] = v;
    pixels[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, side, side, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 6);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** All geometry lives in model feet with z up; no mutation of MS.build output. */
export class SteelScene {
  readonly scene = new THREE.Scene();
  readonly bounds = new THREE.Box3();
  readonly pieceBounds = new Map<string, THREE.Box3>();
  private imports = new ImportLayers();
  private drawingBounds = new THREE.Box3();
  private importPieceKeys = new Set<string>();
  private root = new THREE.Group();
  private highlight = new THREE.Group();
  private hoverGroup = new THREE.Group();
  private buckets: SteelBucket[] = [];
  private pickMeshes: THREE.Mesh[] = [];
  private bucketByMesh = new Map<THREE.Object3D, SteelBucket>();
  private memberRanges = new Map<string, MemberRange>();
  private textures = [grain(739), grain(2017)];
  private environment: THREE.WebGLRenderTarget;
  private sun = new THREE.DirectionalLight(0xffedda, 2.5);
  private fill = new THREE.HemisphereLight(0xdceafa, 0x71716a, 1.1);
  private concrete: THREE.MeshStandardMaterial;
  private bolts: THREE.MeshStandardMaterial;
  private selectionMaterial: THREE.MeshStandardMaterial;
  private hoverMaterial: THREE.MeshStandardMaterial;
  private outlineMaterial = new THREE.LineBasicMaterial({
    color: SEL_COLOR[1],
    transparent: true,
    opacity: 0.95,
    depthTest: true,
  });
  private grid: THREE.LineSegments | null = null;
  /** Crisp outlines on the steel (built in the worker with the meshes; see EDGE_ANGLE). */
  private edges = new THREE.Group();
  private edgeMaterial = new EdgeMaterial();
  private slab: THREE.Mesh | null = null;
  private colorBy: ColorBy = "steel";
  private raycaster = new THREE.Raycaster();
  private hoverKey: string | null = null;
  private model: Model;

  constructor(
    private renderer: THREE.WebGLRenderer,
    model: Model,
    built?: BuildResult
  ) {
    this.model = model;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentRotation.x = Math.PI / 2;
    this.scene.environmentIntensity = 0.65;
    this.concrete = new THREE.MeshStandardMaterial({
      color: 0xbfc2c5,
      roughness: 0.94,
      metalness: 0,
      bumpMap: this.textures[1],
      bumpScale: 0.012,
    });
    this.bolts = new THREE.MeshStandardMaterial({
      color: 0x343b42,
      roughness: 0.6,
      metalness: 0.78,
    });
    this.selectionMaterial = new THREE.MeshStandardMaterial({
      color: SEL_COLOR[1],
      emissive: SEL_COLOR[1],
      emissiveIntensity: 0.3,
      metalness: 0.6,
      roughness: 0.46,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.hoverMaterial = new THREE.MeshStandardMaterial({
      color: 0xb7c9d9,
      emissive: 0x788d9d,
      emissiveIntensity: 0.2,
      metalness: 0.6,
      roughness: 0.46,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.scene.add(
      this.root,
      this.edges,
      this.highlight,
      this.hoverGroup,
      this.imports.root,
      this.sun,
      this.sun.target,
      this.fill
    );
    this.fill.position.set(0, 0, 1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.normalBias = 0.045;
    this.sun.shadow.bias = -0.00015;
    this.sun.shadow.radius = 3;
    this.raycaster.firstHitOnly = true;
    this.build(built ?? buildBatches(model));
    this.updateTheme();
  }

  private steelMaterial() {
    return new THREE.MeshStandardMaterial({
      color: 0x76818b,
      metalness: 0.72,
      roughness: 0.49,
      envMapIntensity: 1,
      bumpMap: this.textures[0],
      bumpScale: 0.0015,
      // Pushed back a hair so the edge lines on its corners win the depth test without flicker.
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
  }
  private build(built: BuildResult) {
    this.bounds.copy(readBounds(built.bounds));
    this.drawingBounds.copy(this.bounds);
    for (const [key, bounds] of built.pieceBounds)
      this.pieceBounds.set(key, readBounds(bounds));
    for (const data of built.steel) {
      const geometry = unpackGeometry(data);
      const material = this.steelMaterial();
      const mesh = new THREE.Mesh(geometry, material);
      // Only steel batches use the extension; don't patch global THREE prototypes.
      mesh.raycast = acceleratedRaycast;
      mesh.castShadow = mesh.receiveShadow = true;
      freezeTransform(mesh);
      this.root.add(mesh);
      const bucket = {
        mesh,
        material,
        tone: data.tone,
        sequence: data.sequence,
        ranges: data.ranges,
      };
      this.buckets.push(bucket);
      this.pickMeshes.push(mesh);
      this.bucketByMesh.set(mesh, bucket);
    }
    this.memberRanges = indexMemberRanges(
      this.buckets.map(b => ({ geometry: b.mesh.geometry, ranges: b.ranges }))
    );
    for (const [parts, material] of [
      [built.bolts, this.bolts],
      [built.concrete, this.concrete],
    ] as const) {
      for (const data of parts) {
        const mesh = new THREE.Mesh(unpackGeometry(data), material);
        mesh.castShadow = mesh.receiveShadow = true;
        freezeTransform(mesh);
        this.root.add(mesh);
      }
    }
    for (const data of built.edges ?? []) {
      const lines = new THREE.LineSegments(
        new THREE.BufferGeometry()
          .setAttribute("position", new THREE.BufferAttribute(data.position, 3))
          .setAttribute("edgeScale", new THREE.BufferAttribute(data.scale, 1)),
        this.edgeMaterial
      );
      lines.renderOrder = 1;
      freezeTransform(lines);
      this.edges.add(lines);
    }
    this.buildGround();
    this.fitLight();
    this.scene.updateMatrixWorld(true);
    this.renderer.shadowMap.needsUpdate = true;
  }
  setImports(layers: ImportLayer[]) {
    this.imports.set(layers);
    this.bounds.copy(this.drawingBounds).union(this.imports.bounds());
    for (const key of this.importPieceKeys) this.pieceBounds.delete(key);
    this.importPieceKeys.clear();
    for (const [key, bounds] of this.imports.pieceBounds()) {
      this.pieceBounds.set(key, bounds);
      this.importPieceKeys.add(key);
    }
    this.fitLight();
    this.renderer.shadowMap.needsUpdate = true;
  }
  private buildGround() {
    const size = this.bounds.getSize(new THREE.Vector3()),
      center = this.bounds.getCenter(new THREE.Vector3());
    const padding = Math.max(8, Math.max(size.x, size.y) * 0.12);
    let base = this.bounds.min.z;
    if (this.model.cols.length)
      base = this.model.cols.reduce((z, q) => Math.min(z, q.z0), Infinity);
    const w = size.x + padding * 2,
      h = size.y + padding * 2;
    this.slab = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, 0.22),
      this.concrete
    );
    this.slab.position.set(center.x, center.y, base - 0.19);
    freezeTransform(this.slab);
    this.slab.receiveShadow = true;
    this.root.add(this.slab);
    const step = Math.max(5, Math.ceil(Math.max(w, h) / 250 / 5) * 5),
      points: number[] = [];
    const xmin = center.x - w / 2,
      xmax = center.x + w / 2,
      ymin = center.y - h / 2,
      ymax = center.y + h / 2;
    const z = base - 0.078;
    for (let x = Math.ceil(xmin / step) * step; x < xmax; x += step)
      points.push(x, ymin, z, x, ymax, z);
    for (let y = Math.ceil(ymin / step) * step; y < ymax; y += step)
      points.push(xmin, y, z, xmax, y, z);
    const geometry = new THREE.BufferGeometry().setAttribute(
      "position",
      new THREE.Float32BufferAttribute(points, 3)
    );
    this.grid = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color: 0xb7bec5,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      })
    );
    freezeTransform(this.grid);
    this.root.add(this.grid);
  }
  private fitLight() {
    const center = this.bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(
      15,
      this.bounds.getSize(new THREE.Vector3()).length() / 2
    );
    this.sun.position
      .copy(center)
      .add(new THREE.Vector3(-0.55, -0.8, 1.5).multiplyScalar(radius));
    this.sun.target.position.copy(center);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
    const camera = this.sun.shadow.camera;
    camera.position.copy(this.sun.position);
    camera.up.set(0, 0, 1);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    const lightBounds = this.bounds.clone();
    if (this.slab) {
      this.slab.updateMatrixWorld();
      lightBounds.expandByObject(this.slab);
    }
    const shadowBounds = new THREE.Box3();
    for (const x of [lightBounds.min.x, lightBounds.max.x])
      for (const y of [lightBounds.min.y, lightBounds.max.y])
        for (const z of [lightBounds.min.z - 1.2, lightBounds.max.z]) {
          shadowBounds.expandByPoint(
            new THREE.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse)
          );
        }
    camera.left = shadowBounds.min.x - 2;
    camera.right = shadowBounds.max.x + 2;
    camera.bottom = shadowBounds.min.y - 2;
    camera.top = shadowBounds.max.y + 2;
    camera.near = Math.max(0.1, -shadowBounds.max.z - 5);
    camera.far = Math.max(camera.near + 10, -shadowBounds.min.z + 5);
    camera.updateProjectionMatrix();
  }
  /** Show or hide the steel outlines. */
  setEdges(on: boolean) {
    this.edges.visible = on;
  }
  get edgesShown() {
    return this.edges.visible;
  }
  /** Keeps the edge fade in screen pixels; call on resize. */
  setViewport(heightPixels: number, fovDegrees: number) {
    this.edgeMaterial.setViewport(heightPixels, fovDegrees);
  }
  setColorBy(mode: ColorBy) {
    this.colorBy = mode;
    this.buckets.forEach(bucket => {
      let color = new THREE.Color(0x76818b);
      if (mode === "review") {
        const tone = TONES.find(t => t[0] === bucket.tone) || TONES[0];
        color = themeColor(tone[2], tone[3]).lerp(
          new THREE.Color(0x9099a0),
          0.18
        );
      } else if (mode === "sequence")
        color.set(sequenceColor(bucket.sequence, this.model.seqs));
      const stair = bucket.ranges.some(r => r.key.startsWith("stair:"));
      const slab = stair && ["Treads", "Landings"].includes(bucket.sequence);
      bucket.material.metalness = slab ? 0 : 0.72;
      bucket.material.roughness = slab ? 0.9 : 0.38;
      if (mode === "steel" && stair)
        color.set(
          slab ? 0x8c8982 : bucket.sequence === "Railings" ? 0x414a53 : 0x8d969e
        );
      bucket.material.color.copy(color);
    });
  }
  updateTheme() {
    const dark = document.documentElement.classList.contains("dark");
    const paper = themeColor("--ks-paper", dark ? "#171d25" : "#f5f7fa");
    const bone = themeColor("--ks-bone", dark ? "#11161d" : "#edf2f7");
    const top = dark
      ? bone.clone().lerp(new THREE.Color(0x090d13), 0.6)
      : paper.clone().lerp(new THREE.Color(0xd1e2f2), 0.55);
    const bottom = dark
      ? paper.clone().lerp(new THREE.Color(0x323d48), 0.18)
      : paper.clone();
    this.renderer.domElement.style.backgroundImage = `linear-gradient(180deg, ${top.getStyle()}, ${bottom.getStyle()})`;
    this.concrete.color.set(dark ? 0x525a62 : 0xbfc3c7);
    if (this.grid)
      (this.grid.material as THREE.LineBasicMaterial).color.copy(
        themeColor("--ks-rule", dark ? "#76808d" : "#909eaa")
      );
    this.fill.color.set(dark ? 0xbdcee0 : 0xdceafa);
    this.fill.groundColor.set(dark ? 0x465360 : 0x71716a);
    this.renderer.toneMappingExposure = dark ? 1.12 : 1;
    // Darker than the steel in both themes, softer in dark so the model does not look inked.
    this.edgeMaterial.color.set(dark ? 0x0b0f14 : 0x1c232a);
    this.edgeMaterial.setOpacity(dark ? 0.42 : 0.5);
    // Selection stays orange in both themes (not the theme's navy accent).
    const orange = new THREE.Color(SEL_COLOR[1]);
    this.selectionMaterial.color.copy(orange);
    this.selectionMaterial.emissive.copy(orange);
    this.outlineMaterial.color.copy(orange);
    this.setColorBy(this.colorBy);
    this.renderer.shadowMap.needsUpdate = true;
  }
  private aim(x: number, y: number, camera: THREE.Camera): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.raycaster.setFromCamera(
      new THREE.Vector2(
        ((x - rect.left) / rect.width) * 2 - 1,
        (-(y - rect.top) / rect.height) * 2 + 1
      ),
      camera
    );
    return true;
  }
  /** Top of the ground slab (model z). */
  get groundTop(): number {
    return this.slab ? this.slab.position.z + 0.11 : this.bounds.min.z;
  }
  /**
   * Nearest surface under a screen point, for zoom anchoring: steel first, else the ground slab.
   * `distance` is measured along the cursor ray from the camera.
   */
  surfaceAt(
    x: number,
    y: number,
    camera: THREE.Camera
  ): { distance: number; steel: boolean } | null {
    if (!this.aim(x, y, camera)) return null;
    const steel = this.raycaster.intersectObjects(this.pickMeshes, false)[0];
    const imported = this.imports.pick(this.raycaster);
    const ground = this.slab
      ? this.raycaster.intersectObject(this.slab, false)[0]
      : undefined;
    if (
      imported &&
      (!steel || imported.distance < steel.distance) &&
      (!ground || imported.distance <= ground.distance)
    )
      return { distance: imported.distance, steel: true };
    if (steel && (!ground || steel.distance <= ground.distance))
      return { distance: steel.distance, steel: true };
    return ground ? { distance: ground.distance, steel: false } : null;
  }
  /**
   * The nearest solid surface under a screen point, for measuring: steel, bolts, footings, the shown
   * part of an imported model, or the ground slab. Returns the world point and, for anything but the
   * ground, the triangle it lies on (world space) with a test for which of its sides are real edges,
   * so the caller can snap to corners and edges.
   */
  measureHit(
    x: number,
    y: number,
    camera: THREE.Camera
  ): {
    point: THREE.Vector3;
    triangle: [THREE.Vector3, THREE.Vector3, THREE.Vector3] | null;
    isEdge: EdgeTest;
  } | null {
    if (!this.aim(x, y, camera)) return null;
    const solids = this.root.children.filter(
      (o): o is THREE.Mesh =>
        o instanceof THREE.Mesh && o !== this.slab && o.visible
    );
    let hit: THREE.Intersection | undefined = this.raycaster
      .intersectObjects(solids, false)
      .find(h => h.face);
    // Imported models: only what is shown. Hidden parts and filtered-out pieces stay in the batch
    // with no colour, and must not catch the cursor.
    const imported = this.imports.visibleHit(this.raycaster)?.hit;
    if (imported?.face && (!hit || imported.distance < hit.distance))
      hit = imported;
    const ground = this.slab
      ? this.raycaster.intersectObject(this.slab, false)[0]
      : undefined;
    if (hit && hit.face && (!ground || hit.distance <= ground.distance)) {
      const mesh = hit.object as THREE.Mesh;
      const position = mesh.geometry.getAttribute("position");
      const corner = (i: number) =>
        new THREE.Vector3()
          .fromBufferAttribute(position, i)
          .applyMatrix4(mesh.matrixWorld);
      const triangle: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
        corner(hit.face.a),
        corner(hit.face.b),
        corner(hit.face.c),
      ];
      const normal = new THREE.Triangle(...triangle).getNormal(
        new THREE.Vector3()
      );
      return {
        point: hit.point.clone(),
        triangle,
        isEdge: (a, b) =>
          isFeatureEdge(normal, neighbourNormal(mesh, triangle, a, b)),
      };
    }
    if (ground) {
      // The slab's top face, not its sides: a measurement starts on the ground, not inside it.
      const point = ground.point.clone();
      point.z = Math.min(point.z, this.groundTop);
      return { point, triangle: null, isEdge: () => false };
    }
    return null;
  }
  pick(x: number, y: number, camera: THREE.Camera): string | null {
    if (!this.aim(x, y, camera)) return null;
    const hit = this.raycaster.intersectObjects(this.pickMeshes, false)[0];
    const imported = this.imports.pick(this.raycaster);
    if (imported && (!hit || imported.distance < hit.distance))
      return imported.key;
    if (!hit || hit.faceIndex == null) return null;
    const ranges = this.bucketByMesh.get(hit.object)?.ranges;
    if (!ranges) return null;
    return keyAtFace(ranges, hit.faceIndex);
  }
  private clearOverlay(group: THREE.Group) {
    group.children.forEach(object => {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments)
        object.geometry.dispose();
    });
    group.clear();
  }
  setSelected(keys: string[]) {
    this.clearOverlay(this.highlight);
    this.imports.setSelected(keys);
    const { geometries, outlines } = overlayGeometries(keys, this.memberRanges);
    for (const geometry of geometries) {
      const mesh = new THREE.Mesh(geometry, this.selectionMaterial);
      mesh.renderOrder = 2;
      freezeTransform(mesh);
      this.highlight.add(mesh);
      if (outlines) {
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry, 38),
          this.outlineMaterial
        );
        edges.renderOrder = 3;
        freezeTransform(edges);
        this.highlight.add(edges);
      }
    }
  }
  setHover(key: string | null) {
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.imports.setHover(key);
    this.clearOverlay(this.hoverGroup);
    if (!key) return;
    const { geometries } = overlayGeometries([key], this.memberRanges);
    for (const geometry of geometries) {
      const mesh = new THREE.Mesh(geometry, this.hoverMaterial);
      mesh.renderOrder = 1;
      freezeTransform(mesh);
      this.hoverGroup.add(mesh);
    }
  }
  dispose() {
    this.clearOverlay(this.highlight);
    this.clearOverlay(this.hoverGroup);
    this.clearOverlay(this.edges);
    this.edgeMaterial.dispose();
    this.imports.dispose();
    this.root.traverse(object => {
      if (
        object instanceof THREE.Mesh ||
        object instanceof THREE.LineSegments
      ) {
        disposeBoundsTree.call(object.geometry);
        object.geometry.dispose();
      }
    });
    this.buckets.forEach(b => b.material.dispose());
    this.concrete.dispose();
    this.bolts.dispose();
    this.selectionMaterial.dispose();
    this.hoverMaterial.dispose();
    this.outlineMaterial.dispose();
    if (this.grid) (this.grid.material as THREE.Material).dispose();
    this.textures.forEach(t => t.dispose());
    this.environment.dispose();
    this.sun.shadow.dispose();
    this.scene.environment = null;
    this.root.clear();
    this.scene.clear();
    this.memberRanges.clear();
    this.pieceBounds.clear();
    this.bucketByMesh.clear();
    this.pickMeshes = [];
    this.buckets = [];
  }
}

/**
 * Normal of the other triangle that shares the side a-b of `triangle` in this mesh (world space), or
 * null when no triangle does. Uses the mesh's BVH when it has one; small static batches (bolts,
 * footings) are scanned directly.
 */
function neighbourNormal(
  mesh: THREE.Mesh,
  triangle: [THREE.Vector3, THREE.Vector3, THREE.Vector3],
  a: THREE.Vector3,
  b: THREE.Vector3
): THREE.Vector3 | null {
  const inverse = mesh.matrixWorld.clone().invert();
  const la = a.clone().applyMatrix4(inverse),
    lb = b.clone().applyMatrix4(inverse);
  const third = triangle
    .find(p => p !== a && p !== b)!
    .clone()
    .applyMatrix4(inverse);
  const near = (p: THREE.Vector3, q: THREE.Vector3) =>
    p.distanceToSquared(q) < 1e-8;
  let found: THREE.Vector3 | null = null;
  const test = (t: THREE.Triangle) => {
    const points = [t.a, t.b, t.c];
    if (!points.some(p => near(p, la)) || !points.some(p => near(p, lb)))
      return false;
    // The hit triangle itself.
    if (points.some(p => near(p, third))) return false;
    found = t
      .getNormal(new THREE.Vector3())
      .transformDirection(mesh.matrixWorld);
    return true;
  };
  const tree = mesh.geometry.boundsTree;
  if (tree) {
    const box = new THREE.Box3().setFromPoints([la, lb]).expandByScalar(1e-4);
    tree.shapecast({
      intersectsBounds: bounds => bounds.intersectsBox(box),
      intersectsTriangle: t => test(t),
    });
    return found;
  }
  const position = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  const count = index ? index.count : position.count;
  const t = new THREE.Triangle();
  for (let i = 0; i + 2 < count; i += 3) {
    const at = (k: number) => (index ? index.getX(i + k) : i + k);
    t.a.fromBufferAttribute(position, at(0));
    t.b.fromBufferAttribute(position, at(1));
    t.c.fromBufferAttribute(position, at(2));
    if (test(t)) break;
  }
  return found;
}
