import * as THREE from "three";
import {
  componentsText,
  measureParts,
  SNAP_LABELS,
  type Measurement,
  type MeasurePoint,
} from "./measure";

/** Measurement color: reads against grey steel, the sky gradient and the orange selection alike. */
export const MEASURE_COLOR = 0xc026d3;

const dot = (size: number, color: number) =>
  new THREE.PointsMaterial({
    color,
    size,
    sizeAttenuation: false,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });

type Label = { el: HTMLDivElement; at: THREE.Vector3 };

/**
 * Draws measurements over the model: the line, its plan and vertical legs (dashed) when it slopes,
 * both end points, and a label at the middle. Always on top of the steel, so a measurement inside a
 * connection stays visible. Labels are DOM elements over the canvas, moved on every drawn frame.
 */
export class MeasureOverlay {
  readonly group = new THREE.Group();
  private solid = new THREE.LineBasicMaterial({
    color: MEASURE_COLOR,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  private dashed = new THREE.LineDashedMaterial({
    color: MEASURE_COLOR,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.75,
    dashSize: 0.35,
    gapSize: 0.25,
  });
  private ends = dot(7, MEASURE_COLOR);
  private cursorDot = dot(11, MEASURE_COLOR);
  private committed = new THREE.Group();
  private preview = new THREE.Group();
  private cursor: THREE.Points;
  private labels: Label[] = [];
  private previewLabel: HTMLDivElement;
  private snapTag: HTMLDivElement;
  private snapAt: THREE.Vector3 | null = null;
  private previewAt: THREE.Vector3 | null = null;

  constructor(
    private host: HTMLDivElement,
    private format: (feet: number) => string
  ) {
    this.cursor = new THREE.Points(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute([0, 0, 0], 3)
      ),
      this.cursorDot
    );
    this.cursor.visible = false;
    this.cursor.frustumCulled = false;
    this.group.add(this.committed, this.preview, this.cursor);
    this.group.renderOrder = 10;
    this.previewLabel = this.label("sbp-measure-label is-preview");
    this.snapTag = this.label("sbp-measure-snap");
  }
  private label(className: string) {
    const el = document.createElement("div");
    el.className = className;
    el.style.display = "none";
    this.host.appendChild(el);
    return el;
  }
  private draw(target: THREE.Group, a: THREE.Vector3, b: THREE.Vector3) {
    const add = (object: THREE.Object3D) => {
      object.renderOrder = 10;
      object.frustumCulled = false;
      target.add(object);
    };
    add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([a, b]),
        this.solid
      )
    );
    const corner = new THREE.Vector3(b.x, b.y, a.z);
    const parts = measureParts(a.toArray(), b.toArray());
    if (componentsText(parts, this.format)) {
      const legs = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([a, corner, b]),
        this.dashed
      );
      legs.computeLineDistances();
      add(legs);
    }
    add(
      new THREE.Points(
        new THREE.BufferGeometry().setFromPoints([a, b]),
        this.ends
      )
    );
  }
  private clear(target: THREE.Group) {
    target.children.forEach(o =>
      (o as THREE.Line | THREE.Points).geometry.dispose()
    );
    target.clear();
  }
  private text(a: THREE.Vector3, b: THREE.Vector3) {
    const parts = measureParts(a.toArray(), b.toArray());
    const extra = componentsText(parts, this.format);
    return { total: this.format(parts.total), extra };
  }
  private fill(
    el: HTMLDivElement,
    a: THREE.Vector3,
    b: THREE.Vector3,
    n?: number
  ) {
    const { total, extra } = this.text(a, b);
    el.replaceChildren();
    const main = document.createElement("b");
    if (n) {
      const badge = document.createElement("i");
      badge.textContent = String(n);
      main.appendChild(badge);
    }
    main.append(total);
    el.appendChild(main);
    if (extra) {
      const sub = document.createElement("span");
      sub.textContent = extra;
      el.appendChild(sub);
    }
  }
  /** Replace the drawn measurements. */
  set(list: readonly Measurement[]) {
    this.clear(this.committed);
    this.labels.forEach(l => l.el.remove());
    this.labels = list.map((m, i) => {
      const a = new THREE.Vector3(...m.a.p),
        b = new THREE.Vector3(...m.b.p);
      this.draw(this.committed, a, b);
      const el = this.label("sbp-measure-label");
      this.fill(el, a, b, i + 1);
      return { el, at: a.clone().add(b).multiplyScalar(0.5) };
    });
  }
  /** The point under the cursor, and the rubber-band line from the first point when one is set. */
  setCursor(point: MeasurePoint | null, from: MeasurePoint | null) {
    this.clear(this.preview);
    this.previewAt = null;
    this.snapAt = null;
    if (!point) {
      this.cursor.visible = false;
      return;
    }
    const p = new THREE.Vector3(...point.p);
    (
      this.cursor.geometry.getAttribute("position") as THREE.BufferAttribute
    ).setXYZ(0, p.x, p.y, p.z).needsUpdate = true;
    this.cursor.visible = true;
    this.snapAt = p;
    this.snapTag.textContent = SNAP_LABELS[point.snap];
    if (from) {
      const a = new THREE.Vector3(...from.p);
      this.draw(this.preview, a, p);
      this.fill(this.previewLabel, a, p);
      this.previewAt = a.add(p).multiplyScalar(0.5);
    }
  }
  /** Only the first point set, nothing under the cursor (touch, or the cursor left the model). */
  setAnchor(from: MeasurePoint | null) {
    this.clear(this.preview);
    this.previewAt = null;
    if (from)
      this.preview.add(
        new THREE.Points(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(...from.p),
          ]),
          this.ends
        )
      );
    this.preview.children.forEach(o => {
      o.renderOrder = 10;
      o.frustumCulled = false;
    });
  }
  setVisible(on: boolean) {
    this.group.visible = on;
  }
  /** Move the DOM labels to their points; call after each drawn frame. */
  update(camera: THREE.Camera, width: number, height: number) {
    const place = (el: HTMLDivElement, at: THREE.Vector3 | null, dy = 0) => {
      if (!at || !this.group.visible) {
        el.style.display = "none";
        return;
      }
      const v = at.clone().project(camera);
      const inView =
        v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1.05 && Math.abs(v.y) <= 1.05;
      if (!inView) {
        el.style.display = "none";
        return;
      }
      el.style.display = "";
      el.style.transform = `translate(${((v.x + 1) / 2) * width}px, ${((1 - v.y) / 2) * height + dy}px) translate(-50%, -50%)`;
    };
    this.labels.forEach(l => place(l.el, l.at));
    place(this.previewLabel, this.previewAt);
    place(this.snapTag, this.snapAt, -20);
  }
  dispose() {
    this.clear(this.committed);
    this.clear(this.preview);
    this.cursor.geometry.dispose();
    this.labels.forEach(l => l.el.remove());
    this.previewLabel.remove();
    this.snapTag.remove();
    this.solid.dispose();
    this.dashed.dispose();
    this.ends.dispose();
    this.cursorDot.dispose();
  }
}
