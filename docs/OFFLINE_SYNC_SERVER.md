# Offline report synchronization: server contract

This extends the earlier posting repair. Database migration 0010 adds an integer report revision and user-scoped durable operation receipts; 0011 supplies immutable model contribution links. Apply both through the authorized migration procedure before using the new client.

## Report save

`dailyReports.save` keeps its existing payload and accepts:

- `operationId`: UUID, stable for one exact queued mutation and its retries.
- `expectedRevision`: positive integer returned by `dailyReports.get` or the last successful save.

Return value: `{ id, revision }`.

A new report omits `id` and `expectedRevision`. For an existing report, supplying `operationId` requires `expectedRevision`. Legacy online callers may omit both; callers providing an expected revision without an operation ID still get conflict detection. The new offline client always supplies a key and a revision for updates.

The receipt key is `(authenticated user ID, operation UUID)`. Its SHA-256 hashes the canonical parsed payload and records mutation kind and response. Receipt creation, report lock/revision validation, child replacements, and acknowledged response commit in one transaction. Two concurrent create retries produce one report. Matching retries return the original response, even if the report subsequently changed. Reusing a key with different content/kind returns `CONFLICT`. Failed transactions leave no committed receipt and may be retried. Current project authorization is checked before every request, including replay.

A stale expected revision returns `CONFLICT` with the current revision in its message. Fetch `dailyReports.get`, show both versions, and require an explicit merge/discard decision. Do not silently substitute the current revision. After a user resolves a conflict, create a new operation ID for the merged payload. Keep the original key and exact payload across ambiguous network failures.

Report save, submit, approve, reject, reopen and production bridge capture/void advance revision. Submit/approval remain online actions in this client. Additive photo attachment records do not change report content or revision and cannot replace/delete existing photos.

## Model contribution preservation

`dailyReports.get.progress` now includes nullable `productionEventId`. Offline/manual save payloads must exclude non-null rows. The save schema rejects a non-null productionEventId in a manual row; linked rows are retained when manual rows are replaced. Report date changes and report deletion are refused while active model contributions remain. Use the bridge's explicit void workflow first. Approve/reopen update linked production event state in the same posting transaction. Tonnage now uses 1e-9 precision rather than currency rounding: one 0.004-ton piece and 100 such pieces remain 0.004 and 0.4 tons, respectively, and reverse to zero.

## Queued photos

`dailyReports.uploadPhoto` accepts:

```ts
{
  operationId: string; // UUID, stable across retries
  projectId: number;
  reportId: number; // resolve local draft ID through save response first
  file: {
    fileName: string;
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    base64: string;
    sha256: string; // lowercase or uppercase 64-character hex
  }
}
```

Response: `{ id: documentId, reportId, sha256 }`. The server checks `dailyreport.create` and `document.upload` on each request, report ownership, and editable draft/rejected state for a new operation. It verifies canonical base64, the decoded 8 MiB limit, SHA-256, and supported image signatures. A reused operation with different filename/content is rejected. A successful receipt replay returns the prior document without uploading another object. Save the draft first, then upload its queued photos, retaining photo bytes until their receipt is acknowledged.

This is bounded whole-file retry, not a chunk-resumable protocol. A failure rolls back the database document/version and receipt. A process crash or database failure after an external storage write can leave an unreferenced storage object; retries still create only one visible attachment. Existing storage generates unique keys and no transactional storage delete exists, so orphan collection is a separate operational need. No delivery claim is made for a partial upload before acknowledgement. Existing postcommit notifications/webhooks remain best effort as documented in archive/POSTING_REPAIR.md.

## Verification

On 2026-11-09, isolated MySQL 8.4 on WSL/loopback port 33079 ran 19 real database router tests successfully. Authorization, storage, bootstrap, notifications and recompute are mocked in that suite; actual report/receipt/document/production rows and transaction locks use MySQL. The tests cover concurrent duplicate creation; optimistic conflicts; changed-payload refusal; receipt user isolation; rechecking the authorization gate on replay; rollback/retry; one photo/document after concurrent retry; checksum rejection; storage failure; linked-row preservation/date/deletion guards; revision transitions; production state transitions; and subcent tonnage approval/reversal, alongside the original posting checks.

Meaningful red checks were executed before repair: the duplicate create returned IDs 2 and 3, stale writes succeeded, and a 0.004-ton approval stored 0. The repaired suite passes. Four unit tests separately check canonical hashing, revision guards, supported photo signatures, malformed payloads and size limits. These do not replace browser offline/reconnect, real authorization, or actual storage delivery acceptance tests; the coordinator runs the client/end-to-end checks separately.

Run the database suite using an explicitly disposable MySQL instance:

```powershell
$env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
pnpm exec vitest run server/services/dailyPosting.mysql.test.ts server/services/offlineOperations.test.ts
```

Each run creates a uniquely named test database and drops only that database. No customer data or deployed service was changed. The current disposable instance was created at `/tmp/keystone-offline-test` after the earlier instance directory no longer existed; its socket is `/tmp/keystone-offline-test/mysql.sock`. Shutdown after all coordinated checks using `mysqladmin --socket=/tmp/keystone-offline-test/mysql.sock -u root shutdown` in WSL.

## Final task-integrity regression checkpoint

The final real-MySQL suite contains 22 passing tests. A no-crew report captured through the actual production router is approved, then rejects task deletion, child creation, reparent/move, indent, bulk move, kind change, and direct erected quantity overwrites. Its .004 tons/1 piece remain intact. Reopen plus explicit contribution void releases the claim and permits task deletion. Direct quantity edits still succeed on a legacy task with no report contribution. This lifecycle uses a deterministic mocked source catalog; the router, services, locks and database are real.

Daily save now locks all referenced crew/progress tasks after its report lock, validates current existence/ownership, and rejects progress on summary tasks before replacing children. Approval repeats a current leaf check under the task locks. Linked model progress additionally requires sequence kind; existing manual progress on ordinary leaf tasks remains supported. New regressions first observed approval of summary progress and an orphan-crew draft committing, then passed after these guards. The legacy mock locking fixture now distinguishes parentId child reads and uses an actual leaf progress target; its 14 tests pass.
