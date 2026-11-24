import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  ImportGeometryCache,
  ImportLoadSession,
  ImportParseGate,
  retainImportRecords,
} from "./lifecycle";
import type { ParsedImport } from "./types";
const parsed = (display?: THREE.Object3D): ParsedImport => ({
  batches: [],
  elements: [],
  nodes: {},
  pieceBounds: [],
  meta: {},
  display,
});
describe("import progress/cache lifetime", () => {
  it("clears stale progress immediately on cancellation/unmount and ignores late completions", () => {
    const publish = vi.fn(),
      session = new ImportLoadSession(publish);
    session.update(1, { stage: "reading", percent: 10 });
    session.update(2, { stage: "indexing", percent: 20 });
    session.finish(1);
    expect(publish).toHaveBeenLastCalledWith({
      2: { stage: "indexing", percent: 20 },
    });
    session.cancel();
    expect(session.controller.signal.aborted).toBe(true);
    expect(publish).toHaveBeenLastCalledWith({});
    const count = publish.mock.calls.length;
    session.update(2, { stage: "indexing", percent: 100 });
    session.finish(2);
    expect(publish).toHaveBeenCalledTimes(count);
    const next = new ImportLoadSession(publish);
    next.update(3, { stage: "reading", percent: 0 });
    expect(publish).toHaveBeenLastCalledWith({
      3: { stage: "reading", percent: 0 },
    });
    next.cancel();
  });
  it("evicts removed imports and prunes retained state so deleted geometry cannot reappear", () => {
    const cache = new ImportGeometryCache(),
      scope = cache.scope(),
      one = parsed(),
      two = parsed();
    scope.reconcile([1, 2]);
    cache.put({ id: 1, sha256: "a" }, one);
    cache.put({ id: 2, sha256: "b" }, two);
    scope.reconcile([2]);
    expect(cache.get({ id: 1, sha256: "a" })).toBeUndefined();
    expect(cache.get({ id: 2, sha256: "b" })).toBe(two);
    expect(retainImportRecords({ 1: one, 2: two }, new Set([2]))).toEqual({
      2: two,
    });
    scope.dispose();
    expect(cache.get({ id: 2, sha256: "b" })).toBeUndefined();
  });
  it("keeps shared live caches until the last viewer closes and disposes source textures/materials/geometry once", () => {
    const texture = new THREE.Texture(),
      material = new THREE.MeshStandardMaterial({ map: texture }),
      geometry = new THREE.BoxGeometry(),
      root = new THREE.Group();
    root.add(
      new THREE.Mesh(geometry, material),
      new THREE.Mesh(geometry, material)
    );
    const gd = vi.fn(),
      md = vi.fn(),
      td = vi.fn();
    geometry.addEventListener("dispose", gd);
    material.addEventListener("dispose", md);
    texture.addEventListener("dispose", td);
    const cache = new ImportGeometryCache(),
      a = cache.scope(),
      b = cache.scope(),
      row = { id: 1, sha256: "x" };
    a.retain(1);
    b.retain(1);
    cache.put(row, parsed(root));
    a.dispose();
    expect(cache.get(row)).toBeDefined();
    expect(td).not.toHaveBeenCalled();
    b.dispose();
    expect(cache.get(row)).toBeUndefined();
    expect(gd).toHaveBeenCalledTimes(1);
    expect(md).toHaveBeenCalledTimes(1);
    expect(td).toHaveBeenCalledTimes(1);
    cache.forget(1);
    b.dispose();
    expect(td).toHaveBeenCalledTimes(1);
  });
  it("explicit deletion evicts even a currently retained import", () => {
    const cache = new ImportGeometryCache(),
      scope = cache.scope();
    scope.retain(4);
    const row = { id: 4, sha256: "abc" };
    cache.put(row, parsed());
    cache.forget(4);
    expect(cache.get(row)).toBeUndefined();
    scope.dispose();
  });
});
describe("bounded parser concurrency", () => {
  it("waits for a running decoder to settle before starting the next parse, including cancellation", async () => {
    const gate = new ImportParseGate(),
      a = new AbortController(),
      b = new AbortController();
    let release!: () => void,
      concurrent = 0,
      peak = 0;
    const first = gate.run(a.signal, async () => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      await new Promise<void>(r => {
        release = r;
      });
      concurrent--;
      return 1;
    });
    await Promise.resolve();
    const secondWork = vi.fn(async () => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      concurrent--;
      return 2;
    });
    const second = gate.run(b.signal, secondWork);
    a.abort();
    await Promise.resolve();
    expect(secondWork).not.toHaveBeenCalled();
    release();
    expect(await first).toBe(1);
    expect(await second).toBe(2);
    expect(peak).toBe(1);
  });
  it("skips cancelled queued work and releases the gate after rejection", async () => {
    const gate = new ImportParseGate(),
      signal = new AbortController();
    signal.abort();
    const work = vi.fn(async () => 1);
    await expect(gate.run(signal.signal, work)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(work).not.toHaveBeenCalled();
    await expect(
      gate.run(new AbortController().signal, async () => {
        throw new Error("damaged");
      })
    ).rejects.toThrow("damaged");
    expect(await gate.run(new AbortController().signal, async () => 3)).toBe(3);
  });
});
