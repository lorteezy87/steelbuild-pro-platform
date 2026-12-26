// The wheel zoom glides to its stop. Real OrbitControls, mocked renderer and scene, motion not reduced.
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
    appearance: { modelQuality: "balanced", reduceMotion: false },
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
/** Runs the frame loop for `frames` frames, 16 ms apart, starting after `from` ms. */
function run(v: any, frames: number, from = 1000) {
  for (let i = 1; i <= frames; i++) v.draw(from + i * 16);
}
function at(v: any) {
  v.controls.target.set(0, 0, 10);
  v.camera.position.set(0, -80, 50);
  v.controls.update();
}
describe("eased wheel zoom", () => {
  it("moves part of the way on the first frame and ends exactly where an instant zoom ends", () => {
    const glide = viewer().v,
      instant = viewer().v;
    at(glide);
    at(instant);
    const start = glide.camera.position.clone();
    instant.zoomBy(2, 400, 300);
    glide.zoomBy(2, 400, 300, true);
    expect(glide.camera.position.distanceTo(start)).toBe(0);
    run(glide, 1);
    const first = glide.camera.position.distanceTo(start),
      whole = instant.camera.position.distanceTo(start);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(whole * 0.5);
    run(glide, 120, 1016);
    expect(
      glide.camera.position.distanceTo(instant.camera.position)
    ).toBeLessThan(1e-6);
    expect(
      glide.controls.target.distanceTo(instant.controls.target)
    ).toBeLessThan(1e-6);
    glide.dispose();
    instant.dispose();
  });
  it("adds quick notches together instead of restarting from where the glide has reached", () => {
    const glide = viewer().v,
      instant = viewer().v;
    at(glide);
    at(instant);
    for (let i = 0; i < 3; i++) {
      instant.zoomBy(1, 400, 300);
      glide.zoomBy(1, 400, 300, true);
      run(glide, 2, 1000 + i * 32);
    }
    run(glide, 160, 2000);
    expect(
      glide.camera.position.distanceTo(instant.camera.position)
    ).toBeLessThan(1e-6);
    glide.dispose();
    instant.dispose();
  });
  it("keeps the view direction fixed while gliding", () => {
    const { v } = viewer();
    at(v);
    const before = v.camera.getWorldDirection(new THREE.Vector3());
    v.zoomBy(3, 400, 300, true);
    for (let i = 1; i <= 20; i++) {
      v.draw(1000 + i * 16);
      expect(
        v.camera.getWorldDirection(new THREE.Vector3()).angleTo(before)
      ).toBeLessThan(1e-6);
    }
    v.dispose();
  });
  it("stops gliding when a drag starts, and stays put afterwards", () => {
    const { v } = viewer();
    at(v);
    v.zoomBy(3, 400, 300, true);
    run(v, 3);
    v.controlStart();
    const held = v.camera.position.clone();
    run(v, 30, 1100);
    expect(v.camera.position.distanceTo(held)).toBeLessThan(1e-9);
    v.dispose();
  });
  it("asks for another frame only while the glide is in flight", () => {
    const { v } = viewer();
    at(v);
    const frames = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", frames);
    v.frame = 0;
    v.zoomBy(1, 400, 300, true);
    for (let i = 1; i <= 200; i++) {
      v.frame = 0;
      v.draw(1000 + i * 16);
    }
    frames.mockClear();
    v.frame = 0;
    v.draw(5000);
    expect(frames).not.toHaveBeenCalled();
    v.dispose();
  });
});
