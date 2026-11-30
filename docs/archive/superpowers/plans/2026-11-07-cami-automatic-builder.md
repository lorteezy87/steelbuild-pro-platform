# CAMI Automatic Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Build all three CAMI stair assemblies in one action with explicit estimates and no paid API.

**Architecture:** A CAMI-specific layout profile reconciles known walking-level sequences with evidence extracted from all current sheets. Every inferred placement and simplified member remains estimated. Generated assemblies and overrides are stored separately from manual stairs; a new model tab reads authenticated PDFs and builds an inspectable draft.

**Tech Stack:** TypeScript, Zod, PDF.js, React, existing tRPC/MySQL settings, Three.js.

**Spec:** ../specs/2026-11-07-cami-automatic-builder-design.md (approved by user).

## Global Constraints

- All three stair assemblies; include clearly marked estimates.
- No paid API dependency; preserve Manus hosting and the local edition.
- Preserve existing manual stairs and framing reads.
- Never describe estimated geometry as verified or fabrication-ready.

## Review Focus

- Missing/unrelated sheets must not silently generate a complete CAMI result.
- Changed revisions must invalidate review and stale override retention.
- Steel elevations and repeated views must not create duplicate flights.
- Cancelled or failed reads must preserve the previous saved assembly.
- Geometry/data limits and generated component identities must remain deterministic.

## Task 1: Evidence and generation

Files: shared/cami.ts, shared/camiProfiles.ts; client/src/features/model/cami.test.ts.
Interfaces: CamiPage, CamiDraft, buildCamiDraft(pages), camiDraftSchema, camiSourceKey(sources).

- [x] Write failing tests for three assemblies, source coverage, 31 stable flight identities, explicit estimates, missing sheets, conflicting equations, and TOS exclusion.
- [x] Implement profiles scoped to the inspected CAMI drawing families; source matching and component evidence; all unsupported profile values marked estimates.
- [x] Verify against all 37 actual extracted CAMI sheets and unit fixtures.

## Task 2: Geometry and persistence

Files: client/src/features/model/camiModel.ts, domain.ts, server/routers/model.ts, cami.test.ts.
Interfaces: buildCamiModel(draft, filters) -> Model; optional Settings.cami with schema validation.

- [x] Add failing tests for nonduplicated shared landings, finite geometry, assembly separation, deterministic component keys, and settings round trips retaining manual stairs.
- [x] Build flights, shared landings, support frames/members and illustrative rails; source/estimate selection metadata.
- [x] Add optional validated generation data to authenticated, versioned settings; avoid new database migration by storing compact parameters rather than meshes/raw PDF data.
- [x] Run targeted tests and isolated persistence checks.

## Task 3: Automatic builder UI

Files: client/src/features/model/CamiBuilder.tsx, ModelTab.tsx.

- [x] Read latest PDF revisions in bounded sequential batches with progress, cancellation and per-sheet errors. Yield to the UI; never commit a partial cancelled read.
- [x] Add Build all CAMI stairs, generated draft/saved distinction, assembly/component/level filtering, source/estimate review, overrides and rebuild comparison.
- [x] Keep previous saved geometry until Save. Preserve overrides only when source fingerprints are unchanged. Warn on changed/missing source revisions.
- [x] Verify build/preview/save/reload and error controls in isolated QA; no live CAMI database writes.

## Task 4: Review and handoff

- [x] Run check, full tests and production build; compare generated geometry with source isometrics and dimension checks.
- [x] Fresh whole-change review; resolve important findings.
- [x] Update CAMI documentation with coverage and limitations; package and verify a secrets-free Manus ZIP.

## Execution ledger

User explicitly approved implementation; proceeding inline without another approval round. This extracted source has no Git repository, so do not create worktrees or invent commit history. The prior ZIP preserves the baseline.
Ruling: use explicit CAMI layout profiles rather than claim a general multi-view inference engine. Profile-derived topology, dimensions without an associated note, framing placements and details are estimates. This makes all-three generation possible without hiding uncertainty; changed/unrecognized drawing families must be flagged.

## Completion evidence

Tasks 1–3 complete: targeted CAMI and stair tests passed; real 37-page check produced 3 assemblies / 31 flights / 31 shared landings / 1,559 finite components. Isolated QA router save/read preserved manual stairs, rejected stale/invalid/anonymous writes and restored prior QA settings. Browser built all 37 source PDFs, saved/reloaded, filtered Stair 3/materials, cancelled a rebuild without changing saved geometry, and discarded an edited width back from 5 to 4.5 feet. Browser warning/error log was empty.
Final review: fresh cami_final_review agent identified two important issues. Fixed unreadable/unrelated sheets incorrectly satisfying coverage and component offsets transferring to another part after flight topology edits; both reproduced RED then passed GREEN. Also tested and fixed nonfinite translations, duplicate component identities, standalone HOLD and EQ.RISER notes. Full suite: 398/398; TypeScript and production build passed.
Final rulings: no Git/worktree/merge operations because this is an extracted archive, with the previous ZIP retained as baseline; handoff is the requested source archive. CAMI profiles are deliberately estimated and do not implement general vector registration; incorrect profile assumptions require user review/correction and remain flagged. No deferred review findings.
Task 4 handoff: MANUS_IMPORT.md and CAMI-AUTOMATIC-BUILDER.md record operation, validation and limitations. Archive packaging verifies excluded secrets/runtime data and source hashes. Live CAMI database was read only; writes were limited to steelbuild_local_test.
