# Automatic CAMI stair assembly builder

## Agreed intent

Generate all three complete CAMI stair assemblies from the project's drawings, without requiring the user to enter each flight. The user has chosen to include clearly marked estimates where drawings conflict or omit information. Preserve the existing app and its Manus-hosted operation. The reconstruction adds no paid API dependency.

This is a substantial new reconstruction workflow, not an extension that repeats the current single-flight template. The deliverable is updated source and a Manus upload ZIP, with validation against the available CAMI set.

## Evidence inspected

The local CAMI register contains 37 PDF sheets: 13 for Stair 1, 15 for Stair 2 and 9 for Stair 3. All sheets have embedded text. The set includes 15 plan sheets, elevations and sections/details, and one isometric sheet per stair assembly. All 37 sheets were indexed; representative plans and all three isometric drawings were visually inspected.

Stair 1 is a tall switchback assembly with varying flight dimensions. Stair 2 changes layout at its lower levels and includes suspended supporting members. Stair 3 is a shorter, distinct assembly with supporting frames and different walking-surface and steel elevations. Repeating a generic flight would reproduce the existing accuracy problem.

Examples needing explicit interpretation:

- E3207 contains a tread equation stating 11 treads × 11 inches = 10 ft 0 in. These values disagree by one inch.
- E3301 distinguishes top-of-steel elevations from top-of-landing elevations; both must not be treated as new walking levels.
- Stair 2 sheets carry railing/cable hold notes. Display their status separately from geometric confidence. A depicted component can be dimensioned but still on hold.
- Repeated UP/DOWN plan views and two isometric views of one stair must not create duplicate flights or duplicate assemblies.

## Approaches and selection

1. **Drawing-based automatic assembly with visible estimates — selected.** Read embedded text and vector geometry, associate plan/elevation/detail references, use geometric constraints, and fill remaining gaps with labeled estimates. This keeps API fees out of the workflow and preserves traceable evidence.
2. **Only generate fully supported geometry.** More conservative, but leaves gaps rather than presenting complete previews. The user explicitly chose estimates instead.
3. **Paid vision-model reconstruction.** Potentially helpful for recognition, but adds external services and still needs dimensional checks. Not selected because it conflicts with the existing no-API-fee preference.

## User experience

Add **Build all CAMI stairs** to the Model workspace. The action scans the current drawing revisions, reports progress, and creates a new generated draft containing Stair 1, Stair 2 and Stair 3. No per-flight entry is required for this initial build.

Show an assembly selector, level filters, component filters, and the existing Top/Front/Side/Perspective controls. Display the assemblies separately or side by side for inspection. Side-by-side spacing is a display arrangement, not a claim about their actual positions in the building. Where building registration is unsupported, explicitly label each assembly's local origin.

Default appearance distinguishes:

- **Drawing-supported:** geometry associated with explicit dimensions and source references. This label does not mean a person has approved it.
- **Estimated:** orange geometry with an explanation of the assumed values and evidence used.
- **Conflicting:** visible conflict indicator and both competing values, with the chosen estimated value identified.
- **On hold:** separate status badge/filter reflecting the drawing note.

Clicking a component shows its source sheets, revisions, pages, dimensional evidence and estimates. The user can review exceptions and override values; they do not need to rebuild each flight manually. Generated results remain unreviewed until checked.

## Reconstruction design

### Read and index the drawings

Process all current CAMI sheets with bounded concurrency and progress/cancellation. Preserve text coordinates, rotations, vector linework, dimensions, member marks, view captions, references and revision identity. Separate plan, elevation, section/detail, key-plan and isometric views. Do not use key plans or isometrics as measured orthographic plans.

The first implementation is explicitly CAMI-focused, using the available drawing families and layouts. It must not advertise universal PDF-to-BIM capability. New or changed layouts that cannot be matched produce visible warnings instead of reusing obsolete geometry silently.

### Reconcile evidence

Associate flights and landings across views using stair identity, level labels, grid references, member marks, section references and spatial proximity within a view. Deduplicate repeated views. Classify elevations by datum: walking surface, landing, steel or other reference.

Prefer explicit dimensions associated with the component. Cross-check tread count × spacing, riser count, total rise, landing elevations and continuity. Use calibrated vector geometry where dimensions are absent. Retain the competing evidence when it disagrees; an inferred choice is always marked estimated.

### Generate assemblies

Create flights, individual treads, stringers, shared landings, landing support frames/beams, depicted support columns/rods, guardrails and handrails. Model the different lower-level layouts rather than applying one repeated switchback rule to every level.

Represent shared landings once, with their actual or estimated footprint and openings; do not attach duplicate slabs to adjacent flights. Separate walking-surface elevations from support-steel elevations. Use the depicted sections where identifiable, and mark fallback sections or connection representations as estimates.

Do not claim fabrication-level bolt, weld, connection or cable-detail fidelity from incomplete information. Simplified components remain explicitly identified as simplified or estimated.

### Estimate responsibly

Use evidence in this order: directly associated dimension; corroborating section/detail; dimensioned repeated component within the same assembly; calibrated geometry; documented assembly-specific fallback. Record the method and value used. Do not silently change an explicit value to make the model close.

If a flight's endpoints cannot be reconciled, generate an estimated placement only when it can be bounded by the surrounding geometry and show the discrepancy in the review list. If the source is absent or unreadable, report that coverage limitation; do not label an unbounded guess as a completed assembly.

## Storage and compatibility

Store generated assemblies separately from existing manually entered stairs and framing reads, with source revision fingerprints, generation version, component evidence and overrides. Rebuilding creates a replacement draft for review instead of destroying saved work. Apply stable component identities so reruns do not duplicate geometry and reviewed overrides can be retained when their source evidence is unchanged.

Persist through the app's authenticated backend with the existing project permissions and optimistic conflict checks. Preserve compatibility with older saved stair settings. Keep parsing independent of the hosting provider; Manus uses its existing drawing URLs, storage, database and authentication.

Do not upload private CAMI PDFs, live database contents, account credentials or local QA records inside the source ZIP. Manus should use the drawings already in its workspace.

## Acceptance and verification

1. One action processes the available current revisions and produces drafts for all three stairs without per-flight typing.
2. Every generated component is assigned to one stair assembly and has evidence or an explicit estimate reason.
3. Repeated plan/elevation/isometric depictions do not duplicate components.
4. Walking elevations, known runs, tread counts and selected member dimensions are checked against the drawing set; steel elevations do not create ghost flights.
5. Shared landings connect the intended flights, and gaps/overlaps or conflicting notes appear in the review list.
6. All three assemblies are visually compared with their isometric sheets and representative plans/elevations. Isometric resemblance alone is insufficient proof of dimensional accuracy.
7. Save/reload, revision-change warnings, rerun behavior, overrides, permissions and cancellation are tested in an isolated database. Existing CAMI records remain intact.
8. TypeScript, relevant regression tests and the production build pass. The Manus handoff states what was verified locally and what still needs hosted verification.

## Builder-owned choices

Use the existing React, TypeScript, PDF.js and Three.js stack. Prefer browser workers or cooperative batches for parsing to keep the UI responsive. Choose the precise persistence schema after checking existing payload limits; add a migration only if a dedicated generated-assembly record is required. These implementation choices are proposed by the builder, not additional user requirements.

## Current status

Design and drawing assessment only. The automatic builder has not yet been implemented, and the previous CAMI accuracy ZIP does not contain it.
