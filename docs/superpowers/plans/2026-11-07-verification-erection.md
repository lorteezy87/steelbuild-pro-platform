# Verification and Erection Implementation Plan

> Execute inline with superpowers:executing-plans. User requested implementation and chose all pieces. Spec: ../specs/2026-11-07-verification-erection.md.

- [x] Task 1: shared/workspace.ts journal schemas, measurement math, independent milestone history; model/workspaceModel.ts mixed catalog and fingerprinted corrections. Test measurement aspect ratio, invalid calibration, stale geometry and source, stage undo, mixed pieces.
- [x] Task 2: server model workspace mutation and preservation on general settings writes; domain optional workspace data. Validate current piece fingerprints, project sheet/document ownership, optimistic version, server attribution, no silent history pruning. Test pure update contract and isolated authenticated router.
- [x] Task 3: Model workspace tab, selectable model/register, drawing evidence pane with rectangle/calibration/measurement, per-piece checks/corrections, milestones, bulk actions, photo/doc links, history/CSV, stale archive. Browser QA build/read/save/reload and correction/undo.
- [x] Task 4: independent final review, fix important regressions, full tests/check/build, update instructions and package secrets-free Manus ZIP.

Review focus: no stale checked status after geometry/revision changes; no forged author/date; no erased history via existing settings; measurements respect image aspect ratio; unplaced pieces remain accessible; corrections do not turn into verification; statuses independent; external document IDs cannot cross projects; fail with useful validation instead of losing drafts.

Ledger: existing extracted app has no Git; preserve previous ZIP baseline. Ruling: corrections apply to the new workspace view/export while originals remain editable in existing builders, which prevents silent changes to saved source models. Ruling: stage records are independent (bolted/welded may not both apply). Explicitly label generated parts as illustrative, not fabricator marks. No additional approval needed for requested implementation.


Completion ledger:
- Tasks 1–2: measurement/journal/catalog tests, server-owned-history preservation RED→GREEN; server permission, ownership, stale fingerprint/version and forged-history rejection passed. Isolated QA router tested 1,621 pieces, review→correction clearing, stage/undo, photo attachment and preservation. QA-only baseline restored by the fixture.
- Task 3: browser selected CAMI Stair 3 tread, recorded/undid erected, calibrated a synthetic 10-foot QA line and measured the same endpoints, saved evidence/check, changed depth 3→4 inches and observed check reset, reloaded retained correction/detail/calibration/history, bulk-marked three other treads delivered, and exported 1,621-row CSV with three delivered flags. No claim of measured engineering accuracy.
- Fresh review: verification_erection_review found one important issue: draft attachment replacement at same revision did not invalidate checks. Added attachment identities to shared evidence, client/server sheet adapters, catalog fingerprints and current-check validation; reproduced RED→GREEN. Earlier evidence can no longer retain Checked status on a replacement PDF. No deferred findings.
- Added regression for fixed milestone-color categories, RED→GREEN. Final full suite 413/413, TypeScript and production build passed. Existing Vite notices are unchanged categories.
- Handoff docs describe workspace-only corrections, independent stage records, journal bounds, explicit saves, historical records and Manus preview verification. Package validation checks source hashes and exclusion of private/runtime files. No live CAMI mutations.
