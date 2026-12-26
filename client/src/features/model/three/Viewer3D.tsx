import { useEffect, useMemo, useRef, useState } from "react";
import { getPrefs } from "@/lib/prefs";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SteelScene } from "./SteelScene";
import { startModelBuild } from "./buildModel";
import type { BuildResult } from "./buildBatches";
import { MotionResolution, MotionWindow } from "./resolution";
import type { CamView, ViewerProps } from "./types";
import { lenText } from "../lengthText";
import { isInFullscreenPanel } from "@/hooks/useFullscreen";
import { viewerKeyAction } from "./shortcuts";
import { PieceLabels, type LabelMode } from "./labels";
import { MeasureOverlay } from "./measureOverlay";
import {
  MEASURE_DOUBT_WARN_FT,
  MIN_MEASURE_FT,
  measureDoubtFt,
  sixteenthsText,
  measurementLine,
  measureParts,
  componentsText,
  snapPoint,
  type Measurement,
  type MeasurePoint,
} from "./measure";
import { fmtLength } from "@/lib/format";

type Hover = { key: string; x: number; y: number } | null;
type Transition = {
  start: number;
  duration: number;
  fromEye: THREE.Vector3;
  toEye: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
};

/** How fast a wheel zoom closes on its stop: about 90% of the way in a sixth of a second. */
const ZOOM_EASE_PER_SECOND = 14;

export class SteelViewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.05, 5000);
  readonly controls: OrbitControls;
  readonly steel: SteelScene;
  private frame = 0;
  private stopped = false;
  private animation: Transition | null = null;
  private resize: ResizeObserver;
  private theme: MutationObserver;
  private pointers = new Map<number, { x: number; y: number }>();
  private press: {
    x: number;
    y: number;
    moved: boolean;
    multi: boolean;
    button: number;
  } | null = null;
  private lastTap: {
    time: number;
    key: string | null;
    x: number;
    y: number;
  } | null = null;
  private hoverFrame = 0;
  private hoverPosition: { x: number; y: number } | null = null;
  private hovered: string | null = null;
  private selected: string[] = [];
  private resolution: MotionResolution;
  private interacting = false;
  private motionPending = false;
  private updatingControls = false;
  private motionWindow = new MotionWindow();
  private settleTimer: number | undefined;
  /** Wheel zoom state: last event time (gesture start detection), model radius and minimum travel per notch (ft). */
  private lastWheel = 0;
  /** Cooperative wheel: inside a scrolling page, the wheel zooms only after the model is clicked (until the pointer leaves). */
  private engaged = false;
  private hintEl: HTMLDivElement | null = null;
  private hintTimer = 0;
  private sceneRadius = 5;
  private zoomStep = 0.1;
  private pinchSpread = 0;
  /** Eased zoom: camera and pivot travel the frame loop still has to apply (model feet). */
  private zoomEye = new THREE.Vector3();
  private zoomPivot = new THREE.Vector3();
  private lastDraw = 0;
  private initialQuality = getPrefs().appearance.modelQuality;
  private qualityRatio = () =>
    this.initialQuality === "low"
      ? 1
      : this.initialQuality === "balanced"
        ? Math.min(1.5, window.devicePixelRatio)
        : this.initialQuality === "high"
          ? 2
          : window.devicePixelRatio;
  private hasOpenedImports = false;
  private labels: PieceLabels | null = null;
  private labelMode: LabelMode = "off";
  private viewportWidth = 1;
  private viewportHeight = 1;
  private measure: MeasureOverlay | null = null;
  private measuring = false;
  private measureFrom: MeasurePoint | null = null;
  /** A finished measurement (first point, second point). */
  onMeasured: ((a: MeasurePoint, b: MeasurePoint) => void) | null = null;
  /** The viewer asks to turn measuring on or off. */
  onMeasuringChange: ((on: boolean) => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    model: ViewerProps["model"],
    private pick: ViewerProps["onPick"],
    private hover: (value: Hover) => void,
    private noGL: () => void,
    built: BuildResult,
    labelHost?: HTMLDivElement,
    measureHost?: HTMLDivElement
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // Retain MSAA: motion frames run at DPR 1.25 even on high-DPR displays.
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.resolution = new MotionResolution(ratio =>
      this.renderer.setPixelRatio(ratio)
    );
    this.resolution.setDeviceRatio(this.qualityRatio());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setClearColor(0x000000, 0);
    this.camera.up.set(0, 0, 1);
    // Registered before OrbitControls (capture phase) so this zoom replaces its wheel dolly entirely.
    canvas.addEventListener("wheel", this.wheel, {
      capture: true,
      passive: false,
    });
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.rotateSpeed = 0.65;
    this.controls.panSpeed = 0.85;
    this.controls.zoomSpeed = 0.8;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.015;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      // Two fingers pan here; the pinch distance is handled by zoomBy (see move) so it never stalls.
      TWO: THREE.TOUCH.PAN,
    };
    // OrbitControls natively switches left-drag to pan with Shift/Ctrl/Cmd; a still click remains additive selection.
    try {
      this.steel = new SteelScene(this.renderer, model, built);
    } catch (error) {
      this.controls.dispose();
      this.renderer.dispose();
      throw error;
    }
    if (labelHost)
      this.labels = new PieceLabels(labelHost, model, this.steel.pieceBounds);
    if (measureHost) {
      this.measure = new MeasureOverlay(measureHost, fmtLength);
      this.steel.scene.add(this.measure.group);
    }
    const radius = Math.max(
      5,
      this.steel.bounds.getSize(new THREE.Vector3()).length() / 2
    );
    this.sceneRadius = radius;
    this.zoomStep = THREE.MathUtils.clamp(radius / 500, 0.06, 0.6);
    // Small orbit radius floor: wheel zoom passes through it instead of stopping (see zoomBy).
    this.controls.minDistance = Math.max(0.15, radius / 1200);
    this.controls.maxDistance = radius * 18;
    this.camera.far = Math.max(1000, radius * 50);
    this.camera.near = Math.max(0.01, radius / 10000);
    this.controls.addEventListener("change", this.controlChange);
    this.controls.addEventListener("start", this.controlStart);
    this.controls.addEventListener("end", this.controlEnd);
    canvas.addEventListener("pointerdown", this.down);
    canvas.addEventListener("pointermove", this.move);
    canvas.addEventListener("pointerup", this.up);
    canvas.addEventListener("pointercancel", this.cancel);
    canvas.addEventListener("pointerleave", this.leave);
    canvas.addEventListener("dblclick", this.doubleClick);
    canvas.addEventListener("keydown", this.keydown);
    canvas.addEventListener("webglcontextlost", this.contextLost);
    this.resize = new ResizeObserver(this.resized);
    this.resize.observe(canvas);
    this.theme = new MutationObserver(() => {
      this.steel.updateTheme();
      this.invalidate();
    });
    this.theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    this.resized();
    this.setView("3d", false);
  }
  private contextLost = (e: Event) => {
    e.preventDefault();
    this.animation = null;
    this.stopped = true;
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.hoverFrame);
    window.clearTimeout(this.settleTimer);
    this.noGL();
  };
  private controlStart = () => {
    this.dropZoom();
    this.interacting = true;
    this.resolution.setMoving(true);
    this.invalidate();
    this.animation = null;
    this.hovered = null;
    this.hoverPosition = null;
    this.steel.setHover(null);
    this.hover(null);
  };
  private controlEnd = () => {
    this.interacting = false;
    this.invalidate();
  };
  private controlChange = () => {
    // Wheel dolly may start/end before the next rAF; reserve one low-DPR motion frame.
    if (!this.updatingControls) this.motionPending = true;
    this.invalidate();
  };
  private updateControls() {
    this.updatingControls = true;
    try {
      return this.controls.update();
    } finally {
      this.updatingControls = false;
    }
  }
  private resized = () => {
    if (this.stopped) return;
    const w = Math.max(1, this.canvas.clientWidth),
      h = Math.max(1, this.canvas.clientHeight);
    this.viewportWidth = w;
    this.viewportHeight = h;
    this.resolution.setDeviceRatio(this.qualityRatio());
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.steel.setViewport(h, this.camera.fov);
    this.invalidate();
  };
  invalidate = () => {
    if (!this.stopped && !this.frame)
      this.frame = requestAnimationFrame(this.draw);
  };
  private draw = (time: number) => {
    this.frame = 0;
    if (this.stopped) return;
    if (this.animation) {
      const a = this.animation,
        t = Math.min(1, (time - a.start) / a.duration),
        eased = t * t * (3 - 2 * t);
      this.camera.position.lerpVectors(a.fromEye, a.toEye, eased);
      this.controls.target.lerpVectors(a.fromTarget, a.toTarget, eased);
      if (t >= 1) this.animation = null;
    }
    const pending = this.motionPending;
    this.motionPending = false;
    const zooming = this.stepZoom(time);
    this.lastDraw = time;
    const moving = this.updateControls() || zooming;
    const inMotion = this.interacting || moving || !!this.animation || pending;
    const motion = this.motionWindow.sample(inMotion, time);
    // Coalesce discrete wheel events; wait one quiet interval rather than reallocating each tick.
    this.resolution.setMoving(motion.moving);
    window.clearTimeout(this.settleTimer);
    this.settleTimer = undefined;
    if (motion.settleAfter != null)
      this.settleTimer = window.setTimeout(this.invalidate, motion.settleAfter);
    try {
      this.renderer.render(this.steel.scene, this.camera);
      if (this.labelMode !== "off")
        this.labels?.update(
          this.camera,
          this.viewportWidth,
          this.viewportHeight
        );
      this.measure?.update(
        this.camera,
        this.viewportWidth,
        this.viewportHeight
      );
    } catch {
      this.noGL();
      return;
    }
    // The quiet-period draw restores DPR and is the final crisp frame. No idle loop.
    if (moving || this.animation || pending) this.invalidate();
  };
  /** Measuring mode: clicks place points; piece hover and selection are paused. */
  setMeasuring(on: boolean) {
    if (this.measuring === on) return;
    this.measuring = on;
    this.measureFrom = null;
    this.measure?.setCursor(null, null);
    this.hovered = null;
    this.steel.setHover(null);
    this.hover(null);
    this.canvas.style.cursor = on ? "crosshair" : "grab";
    this.invalidate();
  }
  setMeasurements(list: readonly Measurement[]) {
    this.measure?.set(list);
    this.invalidate();
  }
  setEdges(on: boolean) {
    this.steel.setEdges(on);
    this.invalidate();
  }
  /** The snapped point under a screen position, or null over empty sky. */
  private measurePointAt(
    clientX: number,
    clientY: number
  ): MeasurePoint | null {
    const hit = this.steel.measureHit(clientX, clientY, this.camera);
    if (!hit) return null;
    const rect = this.canvas.getBoundingClientRect();
    const toScreen = (p: THREE.Vector3) => {
      const v = p.clone().project(this.camera);
      if (v.z < -1 || v.z > 1) return null;
      return new THREE.Vector2(
        rect.left + ((v.x + 1) / 2) * rect.width,
        rect.top + ((1 - v.y) / 2) * rect.height
      );
    };
    const snapped = hit.triangle
      ? snapPoint(
          hit.point,
          hit.triangle,
          new THREE.Vector2(clientX, clientY),
          toScreen,
          hit.isEdge
        )
      : { point: hit.point, snap: "ground" as const };
    return {
      p: snapped.point.toArray() as [number, number, number],
      snap: snapped.snap,
    };
  }
  private measureClick(clientX: number, clientY: number) {
    const point = this.measurePointAt(clientX, clientY);
    if (!point) return;
    const from = this.measureFrom;
    if (!from) {
      this.measureFrom = point;
      this.measure?.setCursor(point, null);
      this.measure?.setAnchor(point);
    } else {
      if (measureParts(from.p, point.p).total < MIN_MEASURE_FT) return;
      this.measureFrom = null;
      this.measure?.setCursor(null, null);
      this.onMeasured?.(from, point);
    }
    this.invalidate();
  }
  setLabels(mode: LabelMode) {
    if (this.labelMode === mode) return;
    this.labelMode = mode;
    this.labels?.setMode(mode);
    if (mode !== "off") this.labels?.setSelected(this.selected);
    this.invalidate();
  }
  setSelected(keys: string[]) {
    this.selected = keys;
    this.steel.setSelected(keys);
    if (this.labelMode !== "off") this.labels?.setSelected(keys);
    this.steel.setHover(
      this.hovered && !keys.includes(this.hovered) ? this.hovered : null
    );
    this.invalidate();
  }
  setImports(layers: NonNullable<ViewerProps["imports"]>) {
    this.steel.setImports(layers);
    const radius = Math.max(
      5,
      this.steel.bounds.getSize(new THREE.Vector3()).length() / 2
    );
    this.sceneRadius = radius;
    this.zoomStep = THREE.MathUtils.clamp(radius / 500, 0.06, 0.6);
    this.controls.minDistance = Math.max(0.15, radius / 1200);
    this.controls.maxDistance = radius * 18;
    this.camera.far = Math.max(1000, radius * 50);
    this.camera.near = Math.max(0.01, radius / 10000);
    this.camera.updateProjectionMatrix();
    if (!this.hasOpenedImports && layers.some(layer => layer.visible)) {
      this.hasOpenedImports = true;
      this.setView("fit");
    }
    this.invalidate();
  }
  private smoothTo(
    eye: THREE.Vector3,
    target: THREE.Vector3,
    animate: boolean
  ) {
    this.dropZoom();
    // Clear existing damping momentum before a preset to prevent its tail from fighting the animation.
    this.controls.enableDamping = false;
    this.updateControls();
    this.controls.enableDamping = true;
    const reduced =
      getPrefs().appearance.reduceMotion ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduced) {
      this.animation = null;
      this.camera.position.copy(eye);
      this.controls.target.copy(target);
      this.updateControls();
    } else
      this.animation = {
        start: performance.now(),
        duration: 500,
        fromEye: this.camera.position.clone(),
        toEye: eye,
        fromTarget: this.controls.target.clone(),
        toTarget: target,
      };
    this.invalidate();
  }
  setView(view: CamView["v"], animate = true, box = this.steel.bounds) {
    const center = box.getCenter(new THREE.Vector3());
    const verticalFov = THREE.MathUtils.degToRad(this.camera.fov),
      horizontalFov =
        2 * Math.atan(Math.tan(verticalFov / 2) * this.camera.aspect);
    let direction =
      view === "fit"
        ? this.camera.position.clone().sub(this.controls.target).normalize()
        : new THREE.Vector3(0.9, -1.25, 0.9).normalize();
    if (view === "front")
      direction = new THREE.Vector3(0, -1, 0.016).normalize();
    if (view === "side") direction = new THREE.Vector3(1, 0, 0.016).normalize();
    if (view === "top")
      direction = new THREE.Vector3(0, -0.0001, 1).normalize();
    if (direction.lengthSq() < 0.5)
      direction = new THREE.Vector3(0.9, -1.25, 0.9).normalize();
    const right = new THREE.Vector3()
      .crossVectors(direction.clone().negate(), this.camera.up)
      .normalize();
    const up = new THREE.Vector3()
      .crossVectors(right, direction.clone().negate())
      .normalize();
    let distance = this.controls.minDistance * 1.2;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const offset = new THREE.Vector3(x, y, z).sub(center),
            depth = offset.dot(direction);
          distance = Math.max(
            distance,
            depth + Math.abs(offset.dot(right)) / Math.tan(horizontalFov / 2),
            depth + Math.abs(offset.dot(up)) / Math.tan(verticalFov / 2)
          );
        }
    distance = Math.min(this.controls.maxDistance * 0.95, distance * 1.14);
    this.smoothTo(
      center.clone().addScaledVector(direction, distance),
      center,
      animate
    );
  }
  /** Frame one piece (same as double-click). Returns false when the key has no placed geometry. */
  focus(key: string) {
    const box = this.steel.pieceBounds.get(key);
    if (box) this.setView("fit", true, box);
    return !!box;
  }
  /** World-space unit ray from the camera through a screen point. */
  private cursorRay(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector3(
      rect.width ? ((clientX - rect.left) / rect.width) * 2 - 1 : 0,
      rect.height ? (-(clientY - rect.top) / rect.height) * 2 + 1 : 0,
      0.5
    );
    return ndc.unproject(this.camera).sub(this.camera.position).normalize();
  }
  private wheel = (e: WheelEvent) => {
    if (this.stopped || !this.controls.enabled || !this.controls.enableZoom)
      return;
    // Pinch (ctrl+wheel) always zooms. A plain wheel scrolls the page when the page can scroll and the
    // model has not been clicked: the model no longer swallows page scrolling.
    if (!e.ctrlKey && !this.engaged && scrollableAncestor(this.canvas)) {
      // Keep OrbitControls from dollying (it would preventDefault); the browser scrolls the page.
      e.stopImmediatePropagation();
      this.showWheelHint();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    let delta =
      e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1);
    // Trackpad pinch arrives as ctrl+wheel with small deltas.
    if (e.ctrlKey && Math.abs(delta) < 50) delta *= 6;
    const notches = THREE.MathUtils.clamp(-delta / 100, -6, 6);
    // A mouse wheel arrives a notch at a time and glides. A trackpad already sends a smooth stream, so
    // it is applied as it comes: easing it too would make the model trail the fingers.
    if (notches)
      this.zoomBy(notches, e.clientX, e.clientY, Math.abs(notches) >= 0.5);
  };
  /**
   * Zoom toward (notches > 0) or away from the point under the cursor.
   *
   * OrbitControls' dolly scales the camera→pivot distance, so it shrinks geometrically and then stops at
   * minDistance ("runs out of gas"), and the pivot is often far from the steel being looked at. Here the pivot is
   * re-anchored on the surface under the cursor at the start of each gesture (placed on the current view axis, so
   * nothing jumps), travel per notch never drops below a scene-scaled minimum, and at the pivot the camera keeps
   * going (dolly-through) with a short look-ahead pivot that re-anchors on the next surface.
   */
  private zoomBy(
    notches: number,
    clientX: number,
    clientY: number,
    glide = false
  ) {
    const now = performance.now(),
      fresh = now - this.lastWheel > 220;
    this.lastWheel = now;
    this.animation = null;
    if (this.hovered || this.hoverPosition) {
      this.hovered = null;
      this.hoverPosition = null;
      this.steel.setHover(null);
      this.hover(null);
    }
    // Work from where a glide still in flight will end, so quick notches add up instead of restarting.
    const cam = this.camera.position.clone().add(this.zoomEye),
      target = this.controls.target.clone().add(this.zoomPivot),
      view = this.camera.getWorldDirection(new THREE.Vector3()),
      ray = this.cursorRay(clientX, clientY),
      along = ray.dot(view),
      cos = Math.max(0.25, along),
      min = this.controls.minDistance;
    let depth = Math.max(min, target.clone().sub(cam).dot(view));
    if (fresh || depth < min * 2) {
      const hit = this.steel.surfaceAt(clientX, clientY, this.camera),
        // The hit is measured from where the camera is now; the glide's remaining travel is already spent.
        hitDepth = hit ? hit.distance * along - this.zoomEye.dot(view) : null;
      if (notches > 0) {
        if (hitDepth != null && hitDepth > min * 1.5) depth = hitDepth;
      } else depth = Math.max(depth, hitDepth ?? 0, this.sceneRadius * 0.08);
    }
    const k = 0.13;
    let travel: number;
    if (notches > 0)
      travel = Math.max(
        depth * (1 - Math.exp(-k * notches)),
        this.zoomStep * notches
      );
    else
      travel = -Math.min(
        Math.max(
          depth * (Math.exp(-k * notches) - 1),
          this.zoomStep * -notches
        ),
        Math.max(0, this.controls.maxDistance - depth)
      );
    const move = ray.clone().multiplyScalar(travel / cos);
    // Never dolly the eye through the ground slab: stop the descent there and keep sliding along grade.
    const floor = this.steel.groundTop + 0.25;
    if (move.z < 0 && cam.z + move.z < floor) {
      move.z = Math.min(0, floor - cam.z);
      travel = Math.max(0, move.dot(view));
    }
    let nextDepth = depth - travel;
    if (nextDepth < min) nextDepth = Math.max(min, this.zoomStep * 3);
    cam.add(move);
    target.copy(cam).addScaledVector(view, nextDepth);
    if (glide && !this.reducedMotion()) {
      // The pivot stays on the view axis the whole way, so the picture only moves forward or back.
      this.zoomEye.subVectors(cam, this.camera.position);
      this.zoomPivot.subVectors(target, this.controls.target);
    } else {
      this.dropZoom();
      this.camera.position.copy(cam);
      this.controls.target.copy(target);
    }
    this.motionPending = true;
    this.invalidate();
  }
  private reducedMotion() {
    return (
      getPrefs().appearance.reduceMotion ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }
  /** Forget a zoom glide still in flight (a drag, a view preset or a new focus takes over). */
  private dropZoom() {
    this.zoomEye.set(0, 0, 0);
    this.zoomPivot.set(0, 0, 0);
  }
  /** Close part of the remaining zoom travel this frame. True while a glide is still in flight. */
  private stepZoom(time: number) {
    if (!this.zoomEye.lengthSq() && !this.zoomPivot.lengthSq()) return false;
    const dt = this.lastDraw
      ? THREE.MathUtils.clamp((time - this.lastDraw) / 1000, 1 / 240, 0.05)
      : 1 / 60;
    const done =
      this.zoomEye.length() < this.zoomStep * 0.004 &&
      this.zoomPivot.length() < this.zoomStep * 0.004;
    const share = done ? 1 : 1 - Math.exp(-dt * ZOOM_EASE_PER_SECOND);
    const eye = this.zoomEye.clone().multiplyScalar(share),
      pivot = this.zoomPivot.clone().multiplyScalar(share);
    this.camera.position.add(eye);
    this.controls.target.add(pivot);
    this.zoomEye.sub(eye);
    this.zoomPivot.sub(pivot);
    if (done) this.dropZoom();
    return !done;
  }
  private pinchCenter() {
    const [a, b] = [...this.pointers.values()];
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      spread: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }
  private down = (e: PointerEvent) => {
    this.engaged = true;
    this.hideWheelHint();
    this.canvas.focus({ preventScroll: true });
    this.hover(null);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1)
      this.press = {
        x: e.clientX,
        y: e.clientY,
        moved: false,
        multi: e.shiftKey || e.ctrlKey || e.metaKey,
        button: e.button,
      };
    else if (this.press) this.press.moved = true;
    if (this.pointers.size === 2) {
      // Pinch: re-anchor the pivot on the steel between the fingers (on the view axis — no jump).
      const c = this.pinchCenter();
      this.pinchSpread = c.spread;
      const hit = this.steel.surfaceAt(c.x, c.y, this.camera);
      if (hit) {
        const view = this.camera.getWorldDirection(new THREE.Vector3()),
          hitDepth = hit.distance * this.cursorRay(c.x, c.y).dot(view);
        if (hitDepth > this.controls.minDistance * 1.5)
          this.controls.target
            .copy(this.camera.position)
            .addScaledVector(view, hitDepth);
      }
    }
    this.canvas.style.cursor = "grabbing";
  };
  private move = (e: PointerEvent) => {
    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (
        this.press &&
        Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 5
      )
        this.press.moved = true;
      if (this.pointers.size === 2) {
        const c = this.pinchCenter(),
          ratio = this.pinchSpread > 0 ? c.spread / this.pinchSpread : 1;
        this.pinchSpread = c.spread;
        // Every pinch change goes through the same zoom as the wheel (min step, dolly-through, ground floor).
        // Applied per event without a threshold, so slow pinches add up instead of being discarded.
        // Spread ×2 ≈ 5.3 notches ≈ half the distance, matching the fingers.
        if (ratio > 0 && ratio !== 1 && Number.isFinite(ratio))
          this.zoomBy(Math.log(ratio) / 0.13, c.x, c.y);
      }
      return;
    }
    if (e.pointerType === "touch") return;
    this.hoverPosition = { x: e.clientX, y: e.clientY };
    if (!this.hoverFrame)
      this.hoverFrame = requestAnimationFrame(() => {
        this.hoverFrame = 0;
        if (!this.hoverPosition || this.stopped || this.pointers.size) return;
        if (this.measuring) {
          const { x, y } = this.hoverPosition;
          const point = this.measurePointAt(x, y);
          this.measure?.setCursor(point, this.measureFrom);
          if (!point) this.measure?.setAnchor(this.measureFrom);
          this.canvas.style.cursor = "crosshair";
          this.invalidate();
          return;
        }
        const { x, y } = this.hoverPosition,
          key = this.steel.pick(x, y, this.camera),
          rect = this.canvas.getBoundingClientRect();
        if (key !== this.hovered) {
          this.hovered = key;
          this.steel.setHover(key && !this.selected.includes(key) ? key : null);
          this.invalidate();
        }
        this.canvas.style.cursor = key ? "pointer" : "grab";
        this.hover(
          key
            ? {
                key,
                x: Math.min(rect.width - 175, Math.max(8, x - rect.left + 14)),
                y: Math.min(rect.height - 58, Math.max(8, y - rect.top + 14)),
              }
            : null
        );
      });
  };
  private up = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchSpread = 0;
    if (this.pointers.size) return;
    const press = this.press;
    this.press = null;
    this.canvas.style.cursor = this.measuring ? "crosshair" : "grab";
    if (!press || press.moved || press.button !== 0) return;
    if (this.measuring) {
      this.measureClick(e.clientX, e.clientY);
      return;
    }
    const key = this.steel.pick(e.clientX, e.clientY, this.camera);
    this.pick(key, press.multi);
    if (e.pointerType === "touch") {
      const last = this.lastTap,
        now = performance.now();
      if (
        key &&
        last?.key === key &&
        now - last.time < 330 &&
        Math.hypot(e.clientX - last.x, e.clientY - last.y) < 25
      ) {
        this.focus(key);
        this.lastTap = null;
      } else this.lastTap = { time: now, key, x: e.clientX, y: e.clientY };
    }
  };
  private cancel = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchSpread = 0;
    this.press = null;
    this.canvas.style.cursor = this.measuring ? "crosshair" : "grab";
  };
  private showWheelHint() {
    const host = this.canvas.parentElement;
    if (!host) return;
    if (!this.hintEl) {
      const el = document.createElement("div");
      el.setAttribute("role", "status");
      el.textContent =
        "Click the model to zoom with the scroll wheel · Ctrl + scroll zooms anytime";
      el.style.cssText =
        "position:absolute;left:50%;bottom:12px;transform:translateX(-50%);padding:6px 10px;border-radius:4px;" +
        "background:rgba(0,0,0,.72);color:#fff;font-size:12px;pointer-events:none;z-index:5;white-space:nowrap;transition:opacity .2s";
      host.appendChild(el);
      this.hintEl = el;
    }
    this.hintEl.style.opacity = "1";
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hideWheelHint(), 1400);
  }
  private hideWheelHint() {
    if (this.hintEl) this.hintEl.style.opacity = "0";
  }
  private leave = () => {
    this.engaged = false;
    if (this.measuring) {
      this.measure?.setCursor(null, null);
      this.measure?.setAnchor(this.measureFrom);
    }
    this.hoverPosition = null;
    this.hovered = null;
    this.steel.setHover(null);
    this.hover(null);
    this.invalidate();
  };
  private doubleClick = (e: MouseEvent) => {
    if (this.measuring) return;
    const key = this.steel.pick(e.clientX, e.clientY, this.camera);
    if (key) {
      e.preventDefault();
      this.focus(key);
    }
  };
  private keydown = (e: KeyboardEvent) => {
    const action = viewerKeyAction(e, isInFullscreenPanel(this.canvas));
    if (action === "fit" || action === "top" || action === "3d")
      this.setView(action);
    else if (action === "measure") this.onMeasuringChange?.(!this.measuring);
    else if (action === "clear" && this.measuring) {
      // First Escape drops a half-placed measurement; the next leaves measuring.
      if (this.measureFrom) {
        this.measureFrom = null;
        this.measure?.setCursor(null, null);
        this.invalidate();
      } else this.onMeasuringChange?.(false);
    } else if (action === "clear") this.pick(null);
    else if (action === "zoomIn" || action === "zoomOut") {
      const rect = this.canvas.getBoundingClientRect();
      this.zoomBy(
        action === "zoomIn" ? 2 : -2,
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
        true
      );
    } else return;
    e.preventDefault();
  };
  dispose() {
    this.stopped = true;
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.hoverFrame);
    window.clearTimeout(this.settleTimer);
    this.resize.disconnect();
    this.theme.disconnect();
    this.controls.removeEventListener("change", this.controlChange);
    this.controls.removeEventListener("start", this.controlStart);
    this.controls.removeEventListener("end", this.controlEnd);
    this.controls.dispose();
    this.canvas.removeEventListener("wheel", this.wheel, { capture: true });
    window.clearTimeout(this.hintTimer);
    this.hintEl?.remove();
    this.canvas.removeEventListener("pointerdown", this.down);
    this.canvas.removeEventListener("pointermove", this.move);
    this.canvas.removeEventListener("pointerup", this.up);
    this.canvas.removeEventListener("pointercancel", this.cancel);
    this.canvas.removeEventListener("pointerleave", this.leave);
    this.canvas.removeEventListener("dblclick", this.doubleClick);
    this.canvas.removeEventListener("keydown", this.keydown);
    this.canvas.removeEventListener("webglcontextlost", this.contextLost);
    // React reuses this canvas when filters change. Forcing context loss here would poison its next renderer.
    this.labels?.dispose();
    this.measure?.dispose();
    this.steel.dispose();
    this.renderer.dispose();
  }
}

/** True when `el` sits in a vertically scrollable area and moves with it, i.e. a wheel there has a page to move. */
function scrollableAncestor(el: HTMLElement): boolean {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (
      (cs.overflowY === "auto" || cs.overflowY === "scroll") &&
      n.scrollHeight > n.clientHeight + 1
    )
      return true;
    // Pinned (sticky / fixed) or fullscreen: the model does not travel with the page, so the wheel is the model's.
    if (
      cs.position === "sticky" ||
      cs.position === "fixed" ||
      n === document.fullscreenElement
    )
      return false;
  }
  const doc = document.scrollingElement;
  return !!doc && doc.scrollHeight > doc.clientHeight + 1;
}

export default function Viewer3D(props: ViewerProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    labelHost = useRef<HTMLDivElement>(null),
    measureHost = useRef<HTMLDivElement>(null),
    engine = useRef<SteelViewer | null>(null),
    latest = useRef(props),
    focusDone = useRef<number | null>(null);
  latest.current = props;
  const [hover, setHover] = useState<Hover>(null);
  const [building, setBuilding] = useState(true);
  // Kept here, not in the engine, so measurements survive the viewer rebuilding when filters change.
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const measured = useRef(measurements);
  measured.current = measurements;
  useEffect(() => {
    if (!canvas.current) return;
    let viewer: SteelViewer | null = null;
    setBuilding(true);
    setHover(null);
    const cancelBuild = startModelBuild(
      props.model,
      built => {
        if (!canvas.current) return;
        try {
          viewer = new SteelViewer(
            canvas.current,
            props.model,
            (key, additive) => latest.current.onPick(key, additive),
            setHover,
            () => latest.current.onNoGL(),
            built,
            labelHost.current ?? undefined,
            measureHost.current ?? undefined
          );
          engine.current = viewer;
          viewer.onMeasured = (a, b) =>
            setMeasurements(list => [
              ...list,
              { id: (list.at(-1)?.id ?? 0) + 1, a, b },
            ]);
          viewer.onMeasuringChange = on =>
            latest.current.onMeasuringChange?.(on);
          viewer.setEdges(latest.current.edges ?? true);
          viewer.setMeasurements(measured.current);
          viewer.setMeasuring(!!latest.current.measuring);
          viewer.steel.setColorBy(latest.current.colorBy ?? "steel");
          viewer.setLabels(latest.current.labels ?? "off");
          viewer.setImports(latest.current.imports ?? []);
          viewer.setSelected(
            latest.current.selected ??
              (latest.current.sel ? [latest.current.sel] : [])
          );
          if (latest.current.view) viewer.setView(latest.current.view.v);
          const pending = latest.current.focus;
          if (pending && pending.n !== focusDone.current) {
            focusDone.current = pending.n;
            viewer.focus(pending.key);
          }
          setBuilding(false);
        } catch {
          viewer?.dispose();
          engine.current = null;
          latest.current.onNoGL();
        }
      },
      () => latest.current.onNoGL()
    );
    return () => {
      cancelBuild();
      engine.current = null;
      viewer?.dispose();
    };
  }, [props.model]);
  useEffect(() => {
    engine.current?.setLabels(props.labels ?? "off");
  }, [props.labels]);
  useEffect(() => {
    engine.current?.setEdges(props.edges ?? true);
  }, [props.edges]);
  useEffect(() => {
    engine.current?.setMeasuring(!!props.measuring);
  }, [props.measuring]);
  useEffect(() => {
    engine.current?.setMeasurements(measurements);
  }, [measurements]);
  useEffect(() => {
    engine.current?.setImports(props.imports ?? []);
  }, [props.imports]);
  useEffect(() => {
    engine.current?.setSelected(
      props.selected ?? (props.sel ? [props.sel] : [])
    );
  }, [props.selected, props.sel]);
  useEffect(() => {
    if (engine.current) {
      engine.current.steel.setColorBy(props.colorBy ?? "steel");
      engine.current.invalidate();
    }
  }, [props.colorBy]);
  useEffect(() => {
    if (props.view) engine.current?.setView(props.view.v);
  }, [props.view]);
  useEffect(() => {
    const request = props.focus;
    if (!request || !engine.current || request.n === focusDone.current) return;
    focusDone.current = request.n;
    engine.current.focus(request.key);
  }, [props.focus]);
  // Uploaded corners are stored as 32-bit numbers: far from the file's origin they sit on a coarser grid.
  const doubt = useMemo(() => {
    let worst = 0;
    for (const layer of props.imports ?? []) {
      if (!layer.visible) continue;
      let farthest = 0;
      for (const [, b] of layer.parsed.pieceBounds)
        for (const v of [...b.min, ...b.max])
          farthest = Math.max(farthest, Math.abs(v));
      worst = Math.max(worst, measureDoubtFt(farthest, layer.transform.scale));
    }
    return worst;
  }, [props.imports]);
  const member = hover
    ? props.model.pieces.find(q => q.key === hover.key) ||
      props.model.cols.find(q => q.key === hover.key)
    : null;
  return (
    <div className="relative h-full w-full">
      <canvas
        ref={canvas}
        role="img"
        aria-label={props.label || "3D structural steel model"}
        aria-description="Drag to orbit. Right-drag or Shift-drag to pan. Scroll to zoom. Double-click to focus. F fits the model, T looks from above, A shows an angle. M turns measuring on or off; while measuring, click two points, and Escape drops a half-placed point. Shift+F toggles fullscreen. Escape exits fullscreen, or clears selection outside fullscreen. Shift, Control or Command-click toggles multiple pieces."
        tabIndex={0}
        onContextMenu={e => e.preventDefault()}
        className="block h-full w-full cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ks-accent)]"
      />
      <div
        ref={labelHost}
        className="sbp-piece-label-layer"
        aria-hidden="true"
      />
      <div ref={measureHost} className="sbp-measure-layer" aria-hidden="true" />
      {(props.measuring || measurements.length > 0) && (
        <MeasurePanel
          measuring={!!props.measuring}
          doubt={doubt}
          list={measurements}
          onRemove={id =>
            setMeasurements(list => list.filter(m => m.id !== id))
          }
          onClear={() => setMeasurements([])}
          onDone={() => props.onMeasuringChange?.(false)}
        />
      )}
      {building && (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 grid place-items-center text-[13px] text-muted-foreground"
        >
          Building model…
        </div>
      )}
      {hover && member && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 max-w-48 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2.5 py-1.5 text-xs text-[var(--ks-ink)] shadow-md"
          style={{ left: hover.x, top: hover.y }}
        >
          <b className="num block truncate">
            {member.mark || ("len" in member ? "Piece" : "Column")}
          </b>
          <span>
            {member.size || "Unknown section"}
            {"len" in member
              ? " · " + lenText(member.len)
              : " · " + lenText(member.z1 - member.z0)}
          </span>
        </div>
      )}
    </div>
  );
}

/** Measurement list over the model's top-left corner: each length, its plan and vertical legs, copy and clear. */
function MeasurePanel({
  measuring,
  doubt,
  list,
  onRemove,
  onClear,
  onDone,
}: {
  measuring: boolean;
  /** How far off a length on the uploaded model can be (feet); 0 when there is no upload in view. */
  doubt: number;
  list: Measurement[];
  onRemove: (id: number) => void;
  onClear: () => void;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        list.map((m, i) => measurementLine(m, i, fmtLength)).join("\n")
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  const button =
    "rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 py-0.5 text-xs font-medium hover:border-[var(--ks-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]";
  return (
    <section
      aria-label="Measurements"
      className="absolute left-2.5 top-2.5 z-10 w-[min(280px,calc(100%-20px))] rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2 text-[12px] text-[var(--ks-ink)] shadow-md"
    >
      <div className="flex items-center justify-between gap-2">
        <b className="text-[12px]">Measurements</b>
        {measuring && (
          <button type="button" className={button} onClick={onDone}>
            Done
          </button>
        )}
      </div>
      {measuring && (
        <p className="mt-1 text-xs text-muted-foreground">
          Click two points. Corners and edges snap. Esc drops a half-placed
          point.
        </p>
      )}
      {doubt > MEASURE_DOUBT_WARN_FT && (
        <p role="note" className="mt-1 text-xs text-[var(--ks-amber)]">
          The uploaded model sits far from its file origin, so a length measured
          on it can be off by up to {sixteenthsText(doubt)}. Ask for an export
          placed near the project origin.
        </p>
      )}
      {list.length > 0 && (
        <ol className="mt-1.5 max-h-48 space-y-1 overflow-auto">
          {list.map((m, i) => {
            const parts = measureParts(m.a.p, m.b.p);
            const extra = componentsText(parts, fmtLength);
            return (
              <li key={m.id} className="flex items-start gap-2">
                <span className="num w-4 shrink-0 text-muted-foreground">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <b className="num block">{fmtLength(parts.total)}</b>
                  {extra && (
                    <span className="num block text-xs text-muted-foreground">
                      {extra}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={`Remove measurement ${i + 1}`}
                  className="px-1 text-muted-foreground hover:text-[var(--ks-ink)]"
                  onClick={() => onRemove(m.id)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {list.length > 0 && (
        <div className="mt-2 flex gap-1.5">
          <button type="button" className={button} onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" className={button} onClick={onClear}>
            Clear all
          </button>
        </div>
      )}
    </section>
  );
}
