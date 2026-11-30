# Drawing verification and erection workspace

Requested: CAMI drawing-to-model verification plus piece-by-piece erection tracking for all model pieces; source ZIP for Manus. Build on the existing app without replacing original saved models or changing hosting.

Selected implementation: one Model workspace with searchable piece register, independently filterable framing/manual-stair/CAMI views, 3D selection and adjacent PDF detail pane. All current model pieces are listed; unplaced framing remains selectable in the register. Each piece can link to a specific sheet/revision/page and normalized rectangular detail. Two-point scale calibration and a separate measured line permit drawing measurements; calibration is for orthographic views only. A recorded dimension check is not engineering certification or validation of every feature of a part.

Corrections: save per-piece endpoint and section-size overrides in the workspace, with an original/corrected comparison. Preserve original builder data. Corrections apply to the workspace preview and export, not silently to original framing/stair editors. Geometry/source fingerprint changes make earlier records stale. Keep history and require explicit new records; no automatic reassignment across topology changes.

Tracking: independent milestones Delivered, Erected, Bolted, Welded, Inspected (not an assumed cumulative sequence). Each update records actual work date, server-authenticated author and server timestamp, note, optional job-document/photo links. Undo is a new history event, not deletion. Bulk updates are allowed for selected current pieces. Progress totals count pieces, not tonnage; illustrative generated parts are not fabricator piece marks.

Persistence: server-controlled workspace journal in existing model_jobs JSON, using existing project permissions and optimistic version check. General settings saves must preserve the server journal. Validate piece fingerprint, sheet/revision ownership, and document ownership on the server. Existing hosted storage handles optional photo upload. No paid AI dependency or schema migration. Bounds/history limits fail explicitly rather than dropping data.

Verification: pure tests for mixed-model catalog, measurements, stale identities, corrections, independent stages, undo and schema limits; server authorization/conflict/ownership and preservation tests; isolated QA database/browser workflow using actual CAMI sheets. Never write the live CAMI model. Package without credentials, PDFs or database records.

Implementation decisions: single integrated workspace avoids duplicating source links between review and erection screens. The user's explicit implementation request and selection of all pieces authorizes this scope; proceed without another approval round.
