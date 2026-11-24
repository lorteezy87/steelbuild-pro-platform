# Piece capture into official daily production

Official production is approved daily-report progress. Model milestones remain field observations. Marking a piece erected does not automatically approve quantities or create cost postings.

## Operator flow

1. Create/cache a draft daily report for the actual work date.
2. In the model verification workspace select pieces, choose the draft report and a leaf sequence, and use **Capture to daily report**. The server validates the current piece fingerprint and project; it never accepts a weight from this capture request.
3. Review the linked rows in the report. Each source piece contributes exactly one piece. Known pounds are frozen as short tons (pounds / 2000); missing or zero/invalid weight produces a distinct one-piece, zero-ton row marked `[unknown-weight]`. Zero tons here does not mean the steel has zero mass.
4. Submit and approve the report through the existing report workflow. Only then are its linked contributions official. Reopen makes them unofficial and reverses the report posting, while retaining the active piece claim.
5. For a correction, reopen first, give a reason and **Void contribution** in the model panel, then capture it again to the correct draft report/sequence and approve. Voiding removes only its unposted linked progress row; the immutable source evidence and void reason remain in the event ledger. Clearing selection shows all loaded job contributions, including contributions whose original model source disappeared.

Linked rows are preserved by manual report saves. Changing report date with linked rows is refused; void/re-capture explicitly. An active contribution prevents deleting its report. Current report revisions protect against overwriting concurrent bridge/report edits.

## Offline behavior

Unlock the encrypted Field offline vault and cache the job before queueing. Open the model while connected so its report context is cached. **Queue offline capture** stores a stable UUID and key/fingerprint/report/sequence/date/revision payload in that encrypted outbox. Sync revalidates current server sources and report revision; conflicts remain for review. Offline queues do not directly increment official quantities. The already-loaded model can queue selected pieces while disconnected; this change does not claim that an uncached arbitrary model can be opened after an offline browser restart. The dedicated Field offline interface owns queue synchronization and receipts.

## Invariants and identity boundaries

A unique active `(projectId,pieceKey)` database claim prevents one source piece from contributing to two reports or being posted again under a new request ID. A request replay also verifies actor and full requested piece/report/sequence/date payload. A void releases the active claim; the original UUID remains an idempotent replay of its original event, so a corrected capture needs a new UUID.

Supported catalog identities are framing read pieces/columns, manual stair pieces, CAMI-generated pieces and indexed IFC shipping units. IFC GlobalId identity survives a reissue carrying the same GUID; source fingerprint changes do not change an already-frozen contribution. GLB visual-reference meshes have no supported production identity and cannot be captured. IFC parsing resolves parts to their outer shipping assembly and indexes that assembly once, rather than separately indexing its members. The persisted index is the source of truth for capture; the server does not reparse IFC bytes during this operation.

No automatic identity reconciliation exists between different source systems or changed GUIDs/read IDs: an IFC assembly and an independently modeled drawing/manual piece can describe the same physical steel without sharing a key. They require explicit operator reconciliation/voiding; this bridge cannot prove physical uniqueness across arbitrary models, assemblies remodeled as members, or changed source identities. Existing IFC import indexing uses its original database collation; GUIDs differing only by case within one import may already collide there. The new production identity columns use binary collation and preserve case-distinct keys that reach the catalog.

Weights are frozen from the server's persisted source catalog, including stored import weights or model-derived estimates. SourceSnapshot records scope, estimated flag, weight source and unknown-weight state. Capturing is not independent engineering certification of estimated mass. Later model geometry corrections or revised source weights do not rewrite historical quantities; use explicit correction workflow. Live task totals retain precision for small piece weights, while display rounding is separate.

## History and observed validation

Context and history endpoints return at most 100 event records per page, with total/next-cursor metadata. The model panel reports loaded versus total records and supports loading older pages. Voided evidence remains visible. Approval/reopen change event status transactionally with the report posting.

Seven opt-in tests actually passed against a newly created/dropped isolated MySQL schema using the real persisted IFC catalog: immutable 8 lb = 0.004 short-ton capture and UUID replay; concurrent cross-report duplicate rejection; foreign report/sequence, stale fingerprint and wrong-actor replay rejection; missing-weight separation; draft-only void/history retention and recapture; case-distinct GUID capture; and a real blocked two-connection race in which a child is committed while capture waits on the sequence lock, then capture correctly rejects the now-summary sequence. Source catalog loading was not mocked. TypeScript also passed after server/UI integration. The posting agent also ran the actual router/MySQL linked-row test: manual save preserved the link; .004 ton approval, reopen, and reapproval produced .004/0/.004 totals, retained the same progress row and active piece key, and changed event status approved/draft/approved. These tests are not deployed multitenancy, browser-offline or arbitrary source-remapping acceptance evidence.

## Task lifecycle protection

Tasks with daily-report progress or active production contributions cannot be deleted (including through deletion of an ancestor subtree), changed to another kind, have their erected tons/pieces overwritten directly, or made into summaries by create/move/indent/outdent/bulkMove. Guards read current ledger/progress under task locks and hold those locks through the hierarchy mutation. The deletion path locks the current project task tree before enumerating descendants, trading broader contention for a stable subtree. Reopen and explicitly remove/void linked progress first; retained void history does not block later deletion. Capture also checks children with a current locking read, so a child committed while capture waited cannot slip through a repeatable-read snapshot. This does not introduce mixed direct-production-plus-child-rollup semantics.

Actual router lifecycle regression also passed in the 20-test dailyPosting.mysql suite: no-crew capture of an 8 lb fixture, submit/approve, then delete/create-under/move/indent/bulkMove/kind-change rejection; reopen/void released the claim and permitted deletion. That lifecycle test uses actual capture/task/daily routers, Drizzle and MySQL with a deterministic mocked source catalog. The separate seven-test production.mysql suite uses the real persisted IFC catalog. These are distinct evidence scopes.

Direct erected-quantity edits remain supported for legacy/manual tasks with no report progress or active production claims; submitting unchanged quantity values does not trigger the restriction. Corrections to linked official quantities use the report reopen/void workflow.
