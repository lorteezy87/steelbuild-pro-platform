// Regression tests for the 3D zoom (TODO O60): real OrbitControls, mocked renderer/scene, real touch/wheel event math.
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
vi.mock("three", async importOriginal => {
  const real = await importOriginal<typeof import("three")>();
  return {
    ...real,
    WebGLRenderer: class {
      shadowMap = {};
      outputColorSpace: any;
      toneMapping: any;
      setClearColor() {}
      setPixelRatio() {}
      setSize() {}
      render() {}
      dispose() {}
    },
  };
});
vi.mock("../../../lib/prefs", () => ({
  getPrefs: () => ({
    appearance: { modelQuality: "balanced", reduceMotion: true },
    formats: { length: "ftin", weight: "tons" },
  }),
}));
vi.mock("./SteelScene", () => ({
  SteelScene: class {
    bounds = new THREE.Box3(
      new THREE.Vector3(-50, -50, 0),
      new THREE.Vector3(50, 50, 30)
    );
    groundTop = 0.11;
    scene = {};
    pieceBounds = new Map();
    surfaceAt() {
      return null;
    }
    setHover() {}
    setSelected() {}
    setViewport() {}
    setEdges() {}
    updateTheme() {}
    dispose() {}
  },
}));
vi.mock("./buildModel", () => ({ startModelBuild: () => {} }));
vi.mock("../lengthText", () => ({ lenText: () => "" }));
import { SteelViewer } from "./Viewer3D";
class Canvas extends EventTarget {
  style: any = {};
  clientWidth = 800;
  clientHeight = 600;
  root = new EventTarget();
  getRootNode() {
    return this.root;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 600 };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  focus() {}
}
function event(c: Canvas, type: string, id: number, x: number, y: number) {
  const e = new Event(type, { cancelable: true });
  Object.assign(e, {
    pointerId: id,
    pointerType: "touch",
    clientX: x,
    clientY: y,
    pageX: x,
    pageY: y,
    button: 0,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
  });
  c.dispatchEvent(e);
}
function viewer() {
  const c = new Canvas(),
    v = new SteelViewer(
      c as any,
      {} as any,
      () => {},
      () => {},
      () => {},
      {} as any
    ) as any;
  v.controls.enableDamping = false;
  v.controls.enablePan = false;
  return { c, v };
}
beforeEach(() => {
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    clearTimeout: () => {},
    setTimeout: () => 0,
    matchMedia: () => ({ matches: false }),
  });
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
describe("actual touch event math", () => {
  it("keeps slow spreading moving after reaching minDistance", () => {
    const { c, v } = viewer(),
      min = v.controls.minDistance;
    v.controls.target.set(0, 0, 10);
    v.camera.position.set(0, -min * Math.cos(0.02), 10 + min * Math.sin(0.02));
    v.controls.update();
    const before = v.camera.position.clone();
    event(c, "pointerdown", 1, 150, 300);
    event(c, "pointerdown", 2, 650, 300);
    for (let i = 1; i <= 100; i++) {
      event(c, "pointermove", 1, 150 - i * 0.5, 300);
      event(c, "pointermove", 2, 650 + i * 0.5, 300);
    }
    const distance = before.distanceTo(v.camera.position);
    console.log("slow pinch at minDistance", {
      min,
      totalFingerSpreadPx: 100,
      cameraTravel: distance,
    });
    v.dispose();
    expect(distance).toBeGreaterThan(0.01);
  });
  it("clamps touch zoom at the same ground floor as wheel zoom", () => {
    const { c, v } = viewer();
    v.controls.target.set(0, 0, 0);
    v.camera.position.set(0, -1, 1);
    v.controls.update();
    event(c, "pointerdown", 1, 390, 300);
    event(c, "pointerdown", 2, 410, 300);
    // first native dolly is unconstrained by the custom wheel floor
    event(c, "pointermove", 1, 210, 300);
    event(c, "pointermove", 2, 590, 300);
    const z = v.camera.position.z,
      floor = v.steel.groundTop + 0.25;
    console.log("native pinch ground clamp", { z, floor });
    v.dispose();
    expect(z).toBeGreaterThanOrEqual(floor);
  });
  it("wheel zoom at its minimum step still moves through the orbit pivot", () => {
    const { v } = viewer(),
      min = v.controls.minDistance;
    v.controls.target.set(0, 0, 10);
    v.camera.position.set(0, -min * Math.cos(0.02), 10 + min * Math.sin(0.02));
    v.controls.update();
    const before = v.camera.position.clone();
    v.zoomBy(1, 400, 300);
    v.controls.update();
    expect(before.distanceTo(v.camera.position)).toBeGreaterThan(0.05);
    v.dispose();
  });
});
