# Automatic CAMI stair assemblies

Open CAMI → Model → CAMI auto builder and click **Build all CAMI stairs**. Review the draft and click **Save generated model**. This does not replace manual stairs or framing data. Rebuilding changes the draft only until saved; Compare saved model shows the previous saved assembly. Cancel preserves the previous draft/model. Discard restores the saved model through an inline confirmation.

## What this version creates

The inspected 37-sheet set produces Stair 1 (14 flights), Stair 2 (14 flights), and Stair 3 (3 flights), with 31 shared landing platforms, estimated support members, connections and rails. Each stair can be viewed separately, or together in a side-by-side display arrangement. Assembly, component and elevation filters help inspect the model. Materials and component-color display modes are available; orange review mode marks estimated geometry. Select a component for evidence and translation offsets; individual flight dimensions remain editable.

This is an estimated CAMI-specific reconstruction. It reads current PDF text and checks known CAMI level/run/riser profiles against it. It does not reconstruct arbitrary building geometry or register every line in multiple drawing views. All flight associations/placements, landing footprints, supporting steel and rail details still require review. It is not a fabrication model or a verified BIM model. Floor/landing heights are separated from steel elevations where the profile identifies the difference. Repeated isometric views do not create duplicate flights.

## Evidence and changes

Expected sheets: 3D3100 + E3101–E3112, 3D3200 + E3201–E3214, 3D3300 + E3301–E3308. Current revisions are read with progress and cancellation. Missing, unreadable or unrelated sheet text produces incomplete coverage. Source links include sheet, revision and page. HOLD notes and conflicting tread equations remain visible. E3207's 11-tread/10-foot equation is rejected; Stair 3's final Level 2 connection remains explicitly estimated because its stair endpoint and floor elevation differ.

Source identity incorporates extracted text and text placement; revisions or moved/changed labels invalidate retained overrides on rebuild. This is not a fingerprint of all PDF vector graphics. Flight geometry edits invalidate that flight's component offsets to prevent offsets moving to a different tread/rail. Editing a flight does not reposition adjoining shared platforms; inspect and adjust their offsets. Unsaved drafts are retained in the current browser tab when storage permits. The server validates geometry limits and uses existing edit permissions and version-conflict protection.

## Validation

- 398 unit tests passed, including new CAMI generation/coverage/revision/override regressions and Stair 3 EQ.RISER parsing.
- TypeScript check and production build passed. Existing build notices concern bundle size and the runtime platform configuration script.
- Actual 37 local CAMI PDFs generated 3 assemblies, 31 flights, 31 shared landings and 1,559 preview components with finite geometry.
- Isolated QA database: save/read round trip, manual-stair preservation, stale-version rejection, invalid-data rejection and anonymous-write rejection passed.
- Browser: build all 37 PDFs, save and reload, assembly/material filters, cancellation, editing/discard restoration and rendering verified; no browser error/warning logs in the checked session.
- Review compared overall stair layout to the supplied views; member placement, exact platform outlines and detailing remain estimates, not measured accuracy claims.
- Production Manus integration/auth/storage still needs verification in its preview after source import.

The source package preserves the prior manual drawing reader and local/offline edition. The automatic action needs no paid API and uses the existing authenticated drawing URLs.
