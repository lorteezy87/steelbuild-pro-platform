import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { Model } from "../space";
import { PieceLabels } from "./labels";

class FakeSpan {
  hidden = true;
  textContent = "";
  className = "";
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  classList = {
    contains: (name: string) => this.className.split(" ").includes(name),
    toggle: (name: string, force: boolean) => {
      const names = this.className.split(" ").filter(n => n && n !== name);
      if (force) names.push(name);
      this.className = names.join(" ");
    },
  };
}
function fixture() {
  const children: FakeSpan[] = [],
    created: FakeSpan[] = [];
  const host = {
    append: (...nodes: FakeSpan[]) => {
      for (const node of nodes)
        if (!children.includes(node)) children.push(node);
    },
    replaceChildren: () => {
      children.length = 0;
    },
  } as unknown as HTMLDivElement;
  vi.stubGlobal("document", {
    createElement: (type: string) => {
      if (type === "canvas")
        return {
          getContext: () => ({
            font: "",
            measureText: (text: string) => ({ width: text.length * 6 }),
          }),
        };
      const node = new FakeSpan();
      created.push(node);
      return node;
    },
  });
  vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "monospace" }));
  const model = {
    pieces: [
      {
        key: "beam",
        mark: "B12",
        size: "L4X4X1/2",
        p0: [-1, 0],
        p1: [1, 0],
        z: 0,
        endZ: 2,
      },
      {
        key: "unmarked",
        mark: "",
        size: "PL1/2X6",
        p0: [-2, 0],
        p1: [-2, 1],
        z: 0,
      },
      {
        key: "unplaced",
        mark: "B99",
        size: "WT6X20",
        p0: [0, 0],
        p1: [1, 0],
        z: 0,
      },
    ],
    cols: [
      {
        key: "column",
        mark: "C1",
        size: "HSS6.625X.280",
        xy: [2, 0],
        z0: -5,
        z1: 0,
      },
    ],
  } as unknown as Model;
  const placed = new Map(
    ["beam", "unmarked", "column"].map(key => [key, new THREE.Box3()])
  );
  const labels = new PieceLabels(host, model, placed);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return { labels, camera, children, created };
}
afterEach(() => vi.unstubAllGlobals());

describe("O73 scene-local label projection and HTML pool", () => {
  it("starts Off with no nodes and no projection/DOM work", () => {
    const f = fixture();
    f.labels.update(f.camera, 500, 500);
    expect(f.created).toHaveLength(0);
    expect(f.children).toHaveLength(0);
  });
  it("labels placed members and column tops, excludes unplaced pieces, and follows the camera", () => {
    const f = fixture();
    f.labels.setMode("marks");
    f.labels.update(f.camera, 500, 500);
    const nodes = f.children.filter(n => !n.hidden);
    expect(nodes.map(n => n.dataset.key).sort()).toEqual([
      "beam",
      "column",
      "unmarked",
    ]);
    expect(
      nodes
        .find(n => n.dataset.key === "unmarked")!
        .classList.contains("sbp-piece-label-unmarked")
    ).toBe(true);
    const positions = nodes.map(n => n.style.transform);
    f.camera.position.x = 1;
    f.camera.lookAt(0, 0, 0);
    f.camera.updateMatrixWorld();
    f.labels.update(f.camera, 500, 500);
    expect(nodes.map(n => n.style.transform)).not.toEqual(positions);
    expect(f.created).toHaveLength(3);
  });
  it("detaches Off nodes and reuses the exact pool on re-enable without stale visible slots", () => {
    const f = fixture();
    f.labels.setMode("marks");
    f.labels.update(f.camera, 500, 500);
    const original = f.created.slice();
    f.labels.setMode("off");
    expect(f.children).toHaveLength(0);
    expect(original.every(n => n.hidden)).toBe(true);
    f.labels.update(f.camera, 500, 500);
    expect(f.created).toHaveLength(3);
    f.camera.position.set(0, 0, -10);
    f.camera.lookAt(0, 0, -20);
    f.camera.updateMatrixWorld();
    f.labels.setMode("marks+size");
    f.labels.update(f.camera, 500, 500);
    expect(f.created).toEqual(original);
    expect(f.children.every(n => n.hidden)).toBe(true);
    f.labels.dispose();
    expect(f.children).toHaveLength(0);
  });
  it("prioritizes selection without new nodes and updates mode text only on demand", () => {
    const f = fixture();
    f.labels.setMode("marks");
    f.labels.setSelected(["column"]);
    f.labels.update(f.camera, 500, 500);
    expect(f.children[0].dataset.key).toBe("column");
    expect(f.children[0].classList.contains("sbp-piece-label-selected")).toBe(
      true
    );
    f.labels.setMode("marks+size");
    f.labels.update(f.camera, 500, 500);
    expect(f.children[0].textContent).toBe("C1 · HSS6.625X.280");
    expect(f.created).toHaveLength(3);
    f.labels.setSelected([]);
    f.labels.update(f.camera, 500, 500);
    expect(
      f.children.every(n => !n.classList.contains("sbp-piece-label-selected"))
    ).toBe(true);
  });
});
