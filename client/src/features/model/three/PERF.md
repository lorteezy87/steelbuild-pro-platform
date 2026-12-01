# Steel viewer performance

The viewer keeps its existing materials, lighting, 2048-pixel shadows, theme observer, steel/review/sequence colors, orange selection, translucent hover, camera presets, shortcuts, picking callback and public props. `renderBulk` is unchanged. Context loss still invokes the existing PlanView fallback. The existing on-demand rAF and hover throttling remain.

## Changes

- Motion renders at `min(full DPR, 1.25)`, restoring `min(2, devicePixelRatio)` for the final crisp frame. Orbit interaction, damping and camera animation are covered. A 120 ms quiet interval coalesces wheel bursts; a timer requests the final frame without an idle animation loop. DPR allocation happens only on resolution changes, not on every frame. Keep `antialias: true`: the moving frames now run at DPR 1.25 even on high-DPR displays, so disabling MSAA would introduce visible moving-edge aliasing.
- Each steel batch has a `three-mesh-bvh` indirect BVH and a mesh-local accelerated raycast. `firstHitOnly` preserves nearest picking while avoiding all-hit triangle scans. No global Three prototypes are patched. Indirect BVHs leave non-indexed positions and original triangle indices untouched; regression tests force spatial reordering and verify opaque member keys, nearest distances, original `faceIndex`, and `floor(face.a / 3)`. Trees are released during scene disposal.
- Web/end-post bars and anchor rods are open ended; washers and hex nuts remain closed. Seven radial segments are retained to preserve the existing side silhouettes and normals. Static meshes and overlay objects call `updateMatrix()` before disabling `matrixAutoUpdate`.
- Selection and hover copy member ranges from the already-built position/normal arrays. Small selections retain the same `EdgesGeometry(geometry, 38)` outlines. The total-selection outline budget is 30,000 vertices; larger selections retain orange fill without edges. A tested 60,000-vertex budget still cost about 59 ms for 100 mixed members, which justified lowering it. Overlay batches retain the 120,000-vertex cap.
- The Vite module worker builds all steel, anchors, concrete, bounds, member ranges and indirect BVHs. Position, normal, UV and BVH buffers are transferred; the main thread only wraps them and restores the trees without regenerating them. Worker application imports are exactly `geometry.ts`, `buildBatches.ts` and `buildWorker.ts`; space/domain imports are type-only. No DOM or React application modules enter the worker graph. The viewer shows “Building model…” until ready and applies the latest selection/color/view props. Cancellation, stale results, exactly-once completion, error fallback and worker disposal are tested. Worker construction, script/CSP and transfer failures fall back to the same synchronous builder.
- ModelTab makes one speculative import on mount, identical to the existing lazy viewer import, overlapping download with model data loading. The lazy facade and viewer API are unchanged.

## Benchmark

Opt-in command (excluded from normal Vitest runs):

```sh
pnpm exec tsx client/src/features/model/three/benchmark.ts
```

Baseline mode reads a saved pre-change `geometry.ts`, with no BVH and the original regeneration-plus-edges selection pipeline:

```sh
# Use the pre-change Git reference when reproducing after committing these changes.
mkdir -p /tmp/keystone-perf-before
git show <pre-change-ref>:client/src/features/model/three/geometry.ts > /tmp/keystone-perf-before/geometry.ts
ln -s "$PWD/node_modules" /tmp/keystone-perf-before/node_modules
pnpm exec tsx client/src/features/model/three/benchmark.ts --baseline
# An alternate saved baseline path can be supplied with KEYSTONE_BASELINE_GEOMETRY.
```

The synthetic model contains exactly 2,000 members: 1,400 W beams in four sizes, 400 joists and 200 columns with foundations, across three sequences. Counts include steel, anchors and concrete, but exclude the unchanged ground slab/grid. Steel-only vertex counts are 950,400 → 765,600. This fixture differs from the earlier approximately 990k-vertex/9-batch reference, so the table uses this fixture's freshly measured baseline rather than the earlier figures.

Build and selection numbers are medians of three measured repetitions after a warm-up. Selection templates are warmed to match the original scene's retained profile cache. Raycasts use 600 deterministic mixed hit/miss/angled rays after an equal 600-ray warm-up; p95 is the sorted 95th percentile. The worker measurement compiles and executes the actual browser worker module through a Node worker-thread adapter, with real transferable buffers. Temporary worker files are removed automatically.

| Metric                                              |    Before |     After |
| --------------------------------------------------- | --------: | --------: |
| Total model vertices                                | 1,156,800 |   938,400 |
| Total model triangles                               |   385,600 |   312,800 |
| Steel batches                                       |        12 |        11 |
| All model batches                                   |        15 |        14 |
| Main-thread batch build/setup                       | 557.52 ms |   8.03 ms |
| Worker geometry + BVH build                         |         — | 669.30 ms |
| Worker build/transfer round trip, excluding startup |         — | 688.54 ms |
| Worker startup, Node adapter                        |         — |  74.17 ms |
| Synchronous geometry + BVH build (fallback)         | 557.52 ms | 622.78 ms |
| Raycast average                                     | 3.9134 ms | 0.0170 ms |
| Raycast p95                                         | 6.6967 ms | 0.0306 ms |
| Selection overlay, 1 member                         |   0.85 ms |   0.73 ms |
| Selection overlay, 100 members                      |  97.58 ms |   1.94 ms |
| Selection overlay, 500 members                      | 549.64 ms |   7.21 ms |

Removing caps alone (`--no-bvh --legacy-overlays`) reduced the model by 72,800 triangles (18.88%), with a 491.43 ms batch build. Its average raycast remained 3.95 ms: triangle reduction alone does not solve picking. The BVH is responsible for the approximately 231× average-raycast improvement. Worker generation increases total CPU work relative to the old builder because it also constructs acceleration structures; it removes the large UI-thread build stall rather than claiming a faster total load. Main-thread setup includes input structured-clone posting, attribute/tree wrapping, static mesh transforms and range/bounds indexing, not WebGL renderer/PMREM setup, shader compilation or GPU uploads.

GPU frame time and browser visual confirmation were not measured. At full DPR 2, motion DPR 1.25 shades 60.94% fewer drawing-buffer pixels; expect a substantial benefit on fill-rate/bandwidth-limited devices, not an equivalent guarantee for vertex/CPU-bound frames. Shadow maps remain at their existing resolution and update policy. Small models also incur worker startup, while unsupported workers use the synchronous fallback. Large selections intentionally omit only outline edges above the documented budget.

## Dependency and delivery checks

`three-mesh-bvh` is pinned to **0.9.1**. Its declared Three peer range is `>= 0.159.0`, compatible with the project's exact **0.180.0**. Package metadata has no preinstall/install/postinstall/prepare hooks and no runtime dependency beyond the existing Three peer. The existing pinned pnpm 10.18.0 policy in `pnpm-workspace.yaml` was preserved; `pnpm ignored-builds` reported None. Metadata reviewed at [unpkg](https://unpkg.com/three-mesh-bvh@0.9.1/package.json), with usage/serialization guidance from the [upstream project](https://github.com/gkjohnson/three-mesh-bvh).

Final checks: `npx tsc --noEmit` clean; `DATABASE_URL= pnpm test` passes **350 tests in 28 files**; `pnpm build` succeeds; scoped `git diff --check` clean. Vite emitted `Viewer3D-DLsK4FZL.js` at **633.13 kB** (**166.63 kB gzip**) and `buildWorker-B7h3kJL6.js` at **168.39 kB**. Three/BVH implementation markers occur only in these two chunks, not the main HTML entry bundle. The existing large-chunk warning remains; no bundler configuration was changed. The running development server was not touched, no database writes were performed, and no commits or pushes were made.

## Edge lines and measuring (Dec 2026)

- Steel outlines (flange, web, plate and tube corners; `EDGE_ANGLE` 35°) are built in the worker with the meshes, from a per-profile `EdgesGeometry` template scaled and placed like the profile itself, so no per-member edge search runs. Joist web bars get no outlines. On the 2,000-member fixture: worker build 413 → 492 ms median (Node, three runs), 246,400 line vertices, about 3.9 MB of position and size data. The main thread only wraps the transferred buffers.
- `EdgeMaterial` fades each line by the on-screen size of the steel it outlines (`edgeScale` attribute), fully hidden below 3 pixels, so an overview does not turn joist chords into black bars. Steel materials use a small polygon offset so the lines win the depth test without flicker.
- Ambient occlusion (GTAO on the at-rest frame) was tried and not shipped: at connection scale it added little, and rendering through a half-float target changed how the ground grid and thin members blend.
- Measuring raycasts with the same BVHs as picking, once per hover frame, and only while measuring is on.
