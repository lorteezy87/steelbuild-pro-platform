# Drawing-based stair models

The newer reader, calibration, switchback and thickness changes are documented in **CAMI-ACCURACY.md**. For hosted deployment, read **MANUS_IMPORT.md**. The starter record described below exists only in the earlier local database, not in the source ZIP. Saves use the configured app backend (local or hosted).

Open **CAMI → Model → Stair builder**. A separate, unreviewed starter flight is saved for Stair 1, Level 1 to the intermediate landing. It uses E3101/E3107 dimensions: 13 treads at 11 inches, 14 risers, 4 ft 6 in clear width, and elevations 0 to 7 ft 11 5/8 in. Its origin is local to the flight. It is not the complete CAMI stair tower. Verify landing extents, rails, placement and dimensions before extending it.

## Workflow

1. Add a flight and choose its plan drawing/page. The PDF renders locally beside the inputs.
2. Click the bottom and top of the centreline to capture uphill direction. This does not infer scale or alignment across sheets.
3. Use the printed run and elevation note buttons to populate dimensions. Select an elevation drawing to find additional notes. Notes are kept with their drawing references.
4. Set clear width, start X/Y, bottom/top elevations and riser count. All coordinates use feet; section sizes use inches. Each flight needs its own confirmed measurements. Missing geometry is omitted rather than assigned a default height.
5. Configure top landing size/offset, HSS stringers and optional illustrative rails. **Continue from top** creates a draft at the end of the landing; set its elevation, direction and position to match the next flight. Return flights are not automatically aligned.
6. Inspect top/front/side/perspective views. Use **Selected flight only** to inspect complex assemblies. Mark a flight checked only after reviewing it against its drawings.
7. Save the stair model. It is stored locally with conflict detection. Unsaved drafts survive navigation in the same browser tab; save before closing the browser. **Reload saved** discards a local draft after confirmation.

## Changes and limits

- New stair assemblies have sloped hollow HSS stringers, individual treads, top landings, rail posts and rails. Runs and elevations drive the geometry, with N−1 treads for N risers.
- Separate concrete/steel finishes, improved lighting and shadows, quieter ground grid, and front/side camera presets improve legibility.
- Stair, elevation, section and isometric sheets are excluded from automatic flat framing placement. Existing drawing reads are retained. This prevents those views being presented as ordinary floors at zero elevation.
- PDF note recognition handles CAMI's split text and fractions. It does not associate every note with a view automatically. Scans can be traced visually, but automatic structural recognition from raster images is not implemented.
- This is assisted, dimension-driven reconstruction, not a fully automatic BIM conversion or an engineering/fabrication model. Rail layouts, tread/landing thicknesses and connections are illustrative. Assemblies do not feed the framing lift/weight list.
- No external AI service, Manus dependency or API fee was added.

## Verification

TypeScript and production build passed. All 380 unit tests across 33 files passed. Added checks cover split CAMI dimension notes, missing/invalid dimensions, tread count, elevations, sloped and vertical geometry, rotated flights, settings preservation and exclusion of non-plan drawings.

Isolated database tests verified exact save/readback, stale-write rejection, invalid inputs and unauthenticated rejection with outbound Node HTTP disabled. Browser tests verified the 3D preview, front/perspective controls, elevation edit, save/reload and applying real CAMI note values from local QA copies. No captured browser errors occurred. The user database's original framing reads were preserved; pre-stair CAMI settings were backed up under local-data/backups before adding the separate starter flight.

For automatic generation of all three CAMI assemblies, see CAMI-AUTOMATIC-BUILDER.md. Manual stairs remain separate.
