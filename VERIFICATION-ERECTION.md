# Drawing verification and piece erection tracking

## Open the workspace

In any job, open **Model → Verification & erection**. Save your CAMI automatic model, manual stairs or framing reads first. The workspace lists current model pieces by Framing, Manual stairs, and CAMI Stairs 1–3. Unplaced framing pieces remain available in the register even if they have no 3D geometry. Search by mark/name/category, select a register row or click the model.

## Check against drawings

1. Select the piece and its evidence sheet/revision/page. The initial CAMI sheet is a candidate, not an automatic exact-detail match.
2. Click **Select detail**, then two opposite corners around the relevant view. Save detail link to retain the location without claiming a dimension check.
3. To measure, enter a known length in feet, click **Calibrate scale**, and select its two endpoints. Click **Measure distance** and select the measurement endpoints. Use measured value copies the result to the dimension-check field.
4. Enter a dimension label, value and unit, compare it to the model, add a note, and click **Record dimension check**. The server records the signed-in author and timestamp. Checks apply to the listed dimension, not every property of the part or structural adequacy.

Calibration respects the PDF page's aspect ratio and zoom-independent coordinates. Use a printed dimension in an orthographic view, and recalibrate for each differently scaled view. Isometric/perspective images are not reliable scale measurements. The app does not automatically register PDF and 3D coordinates or certify correspondence.

## Correct geometry without losing originals

Expand **Correct this component in the workspace**. Edit start/end X, Y and Z in feet, or section depth/width in inches. Save component correction. Compare original geometry toggles the workspace preview; Restore original geometry removes the override through a recorded event.

Corrections apply to this workspace and its CSV, not the original CAMI builder, manual stair editor or framing reads. Adjacent parts do not automatically move. A correction clears the current dimension check while retaining the old check in history. This release edits a component's endpoints/section envelope, not its detailed fabrication profile.

## Track erection

Delivered, erected, bolted, welded and inspected are independent milestones. Choose the actual work date and add a note before clicking Record. Undo adds another event; it does not delete history. To update multiple pieces, select checkboxes or up to 200 filtered pieces, choose a milestone/date and save the bulk update. Color by milestone shows Complete versus Not recorded.

The workspace supports all current modeled pieces, including columns that appear in the framing model. Generated stair treads, rail segments and support parts are illustrative geometry, not automatically recognized fabrication marks. Counts are model-component counts, not tons or a fabrication bill of materials. The existing Progress tab still reports drawing/model review; field milestones are in this workspace.

## Photos, evidence and history

Select existing job documents, or upload JPEG/PNG/WebP photos up to 10 MB using existing document-upload permissions and storage. Then save a milestone/check/correction to link the selected attachments. Uploaded photos also remain in job Documents if the subsequent piece update is not saved. Up to 10 document links may accompany an event. Links point to job documents; document revisions remain in the document history.

Export piece CSV includes current corrected geometry, review status and milestone flags. Export full history includes all records/events, including historical pieces no longer in the model. The current check summary shows the latest check; earlier checked dimensions remain in the piece history.

## Changes and preservation

Geometry fingerprints and drawing attachment identities prevent older checks/offsets/progress from silently applying to changed geometry. Replacing a PDF at the same revision invalidates related current checks. Evidence attachments are checked independently, including evidence on a sheet separate from the part's model sources. A changed piece remains in history; start a new review cycle with a reason before recording new work on that identity. The new cycle clears its current milestones/check/correction and retains earlier events. Removed/topology-renamed pieces appear under Historical pieces and are not automatically mapped onto replacements.

Save form changes before selecting another piece or leaving the workspace; unsaved form inputs are not automatically persisted. Updates require project-edit permission. Author/time are server-controlled, project document/sheet ownership is validated, concurrent saves reject stale versions, and ordinary model-settings saves preserve the workspace journal.

Current limits: 200 events per piece, 20,000 tracked records, 8 MB workspace journal, 200 pieces per bulk update. Exceeding a limit fails visibly rather than trimming history. Export history before planning archive expansion for a large long-running job.

## Validation and deployment

413 unit tests, TypeScript and production build passed. Independent review identified same-revision attachment replacement; regression checks now cover attachment identity invalidation. Existing Vite notices concern bundle size and the runtime platform config script.

Isolated local QA tested a 1,621-piece CAMI/manual-stair catalog; server-authenticated checks; geometry correction clearing the current check; independent milestones/undo; version, attachment and anonymous rejection; original-model preservation; photo upload/attachment; and journal preservation when a general settings client omits or replaces the workspace field. Unit coverage includes unplaced framing, measurement aspect ratio and stable milestone color categories.

Browser checks used the actual CAMI PDF copies in LOCAL-UI-QA: selected detail, calibration/measurement round trip, saved check, correction, reload, undo, bulk receipt of three pieces and CSV export (1,621 rows, three delivered flags). QA dimension values are synthetic interaction tests, not engineering verification. No live CAMI model data was changed.

No new paid AI/API or database migration is required. Both local and Manus configurations remain available. Manus authentication/storage and hosted deployment must be checked in Manus preview after importing the source.
