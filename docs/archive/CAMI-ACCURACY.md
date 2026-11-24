# CAMI drawing reader and stair accuracy update

## What changed

- Fractional elevations now preserve ordinary fractions, Unicode fractions and CAMI's separate CAD numerator/denominator/slash text items. A trailing dimension no longer causes a fraction to disappear.
- Tread equations support CAMI's `T@`, `EQ.TREAD@`, `EQ.TREADS@`, `11`, `0-11` and `0'-11` spacing formats. A stated run that differs from count × spacing by more than 1/16 inch is not applied automatically.
- Explicit `R@ ... = total rise` notes can set the top from a known bottom, or the bottom from a known top. The printed total is used, including fractional corrections; rounded individual riser heights are not multiplied to invent a total.
- Selected rise, riser-count and tread-spacing evidence is saved with the flight. Conflicting geometry is flagged and cannot be marked checked. Applying a tread note preserves an existing explicit riser count; it infers N+1 only when the field is blank.
- Calibrated two-point plan tracing provides start X/Y, heading and horizontal run in feet. The reference supports rotated views and a shared model origin. Position can be applied without replacing the printed run. A discrepancy above 1/2 inch is shown before applying a trace.
- A switchback helper places an adjacent return flight using a specified clear gap between outside stringer faces. It uses the prior top elevation as the next bottom and reverses direction. Run, risers and top elevation remain unknown until supplied. Straight continuation also clears inherited measurements.
- Tread and landing thicknesses are editable. Thin sections are no longer inflated by the renderer's former 1.2-inch minimum. Top surfaces remain at the dimensioned elevations.
- Save wording works for the configured local or hosted backend. No new cloud service or API fee was introduced.

## Using this with CAMI in Manus

1. Open CAMI → Model → **Stair builder**. Existing framing reads remain separate. Importing this source does not automatically change saved CAMI geometry.
2. Select E3101 for Stair 1 plan evidence and E3107 for elevation evidence. Pick the note belonging to the same flight; a sheet contains multiple views and levels.
3. For the first Stair 1 flight, the checked source evidence includes 13 treads at 11 inches (11 ft 11 in run), 14 risers and a 7 ft 11 5/8 in total rise from level zero. Read width, landing geometry, orientation and location from the appropriate plan. Do not apply a sheet-wide value to every flight.
4. To position flights, choose **Reference dimension (2 points)**. Click two known points within a single plan view. Enter their actual separation, the model X/Y of point 1 and the model heading from point 1 to point 2. Switch to **Flight centreline**, click the bottom and top, then use **Use position + heading** to preserve the printed run. Use the measured run only after checking it against the drawing. Calibration resets on sheet/page/revision URL changes and must be redone for another detail at a different scale.
5. Select an elevation note or total-rise note for each flight. Inspect any conflict messages. Selecting a different sheet does not automatically replace the flight's measurements.
6. For a switchback, set the clear stringer gap and choose return left/right as viewed walking uphill. Check that the original top landing width and lateral offset cover both flights. The helper does not enlarge or invent the shared landing. Read the return flight's own run and risers.
7. Set actual tread/landing thicknesses. Rails remain illustrative. Check Top, Front, Side and Perspective views; save the stair model.

## Evidence and validation

Checked E3101 and E3107 directly with PDF.js against local copies of the CAMI PDFs. Also checked previously extracted PDF text from E3201, E3209 and E3301. Examples preserved exactly include E3101's 7 ft 11 5/8 in landing and E3201's 5 ft 1 7/16 in landing. E3107's five distinct total-rise notes and E3209's six distinct total-rise notes were recognized. This is a targeted dimensional check, not an overall BIM accuracy percentage.

- `npm run check`: passed.
- `npm test`: 388 tests across 34 files passed, including fractional dimensions, inconsistent equations, coordinate transforms, return-flight placement, missing dimensions, evidence conflicts and actual mesh thickness.
- `npm run build`: passed. Existing Vite bundle-size and runtime-config script warnings remain.
- Isolated QA database: save/readback, stale-write rejection, invalid-input rejection and unauthenticated rejection passed. Browser-saved new evidence fields and return-flight values were read back and verified.
- Local browser at 127.0.0.1:3108: note application, conflict warning and disabled review checkbox, save, two-flight preview, switchback placement and calibrated trace tested. Applying position retained the printed run. No captured console warnings/errors during these checks. The reload-confirmation dialog blocked the browser automation, so reload recovery was not completed in that session. The final thin-section rendering fix was verified with mesh bounds and the production build, not a second browser screenshot.

No live user CAMI project records were changed during this update. QA placement was synthetic, not a verified CAMI tower alignment. No hosted Manus deployment was performed or tested here.

## Limits

This remains assisted reconstruction. It does not automatically associate every plan with its elevation or generate the complete CAMI building. Scanned structural pages still require visual tracing and entered dimensions. Calibration applies only to its selected view and cannot correct perspective distortion or nonuniformly stretched scans. Rail layouts, stringer end details and connections require further drawing-specific work. The source-reference text records selected notes; it is not a complete revision-dependency graph. Review landing extents, source revisions and every flight before relying on the model.
