# 3D model view: fluid camera, on-model controls for uploaded models

Date: 2026-12-25. Screen: job → Model → 3D model. Branch `claude/model-viewer-feel`.

## Why

Nick tried a standalone IFC viewer and preferred three things over the app's 3D model view: the camera
moves fluidly, a clicked piece shows everything about it, and the controls sit on the model instead of
in rows above it. He wants those in SteelBuild Pro, in SteelBuild Pro's own look, with measurements that
stay exact.

## Goals

1. Wheel and keyboard zoom glide to their stop instead of jumping a notch at a time.
2. An uploaded model can be narrowed to one level, to chosen piece types, and searched by mark or name,
   from controls on the model.
3. The piece card for an uploaded piece also shows its extents and its bottom and top elevation.
4. Measuring keeps its corner and edge snap, and a test proves a known distance on a real IFC file.

## Non-goals

- Replacing the IFC reader, the saved uploads, the lift hand-off, or the verification workspace.
- Any change to how the model built from drawings is filtered or reviewed.
- A database change.

## Anti-goals

- A measurement that is less exact than today.
- Colours, fonts, blur panels or glows that are not already in the app (`.ux-profile.md`).

## Approaches

1. **Swap in the standalone viewer.** Rejected: its measuring snaps to corners only and is untested, and
   it knows nothing about saved uploads, lift planning or erection tracking.
2. **Keep the app's viewer and reader; bring the feel and the controls over (chosen).** The reader,
   picking, measuring and storage stay as they are. Camera easing goes into `Viewer3D`; the level, type
   and search controls are a new overlay that narrows the upload through the existing
   `ImportLayer.keys` filter.
3. **Rebuild the model screen as a full-window workspace.** Deferred: it touches the built-model review
   tools and cannot be checked here without a running database.

## Design

- **Zoom easing** (`three/Viewer3D.tsx`): `zoomBy` works out the same end position as before, then the
  frame loop closes the gap exponentially. Pinch and trackpad scrolling stay immediate so the model
  tracks the fingers. Reduced motion (setting or system) keeps the instant jump. A drag, a view preset
  or a double-click drops any glide still in flight.
- **Uploaded model controls** (`imports/UploadedModelControls.tsx`, logic in `imports/uploadFilters.ts`):
  level tabs from the IFC storeys, a piece-type list with counts and on/off, and a find box (mark, name,
  profile). Shown on the model when the uploaded model is in view and has indexed pieces. The filter is
  per device and is not saved.
- **Piece card** (`imports/ImportProperties.tsx`): adds Extents and Bottom / top, read from the piece's
  bounds in model feet.
- **Measuring**: no behaviour change. New test parses the IFC fixture and measures a beam's known
  length corner to corner through the app's own snap.

## Left for later (not in this change)

- Pull levels apart. Needs per-level offsets inside the merged upload geometry, and measuring must stay
  true while levels are apart.
- The model's raw property sets in the piece card. The index keeps mark, profile, material, length,
  weight and storey; raw property sets are not stored and need an on-demand reader.
- Full-window layout for the whole Model screen.

## Left to the builder

Control wording and sizes within `.ux-profile.md`; test names.
