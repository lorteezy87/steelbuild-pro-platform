/**
 * Safe integration check: creates dedicated temporary jobs/users, never demo data,
 * never edits an existing job, and removes only its own fixtures in finally.
 * Explicit invocation: pnpm exec tsx scripts/drawings-safe-smoke.ts --run
 * A tiny verification PDF is uploaded to exercise durable storage. Record cleanup
 * does not physically delete that object (the runtime has no storage delete API).
 */
import {
  eq,
} from "drizzle-orm";
import {
  drawingRevisions,
  drawingSheets,
  wfItems,
  drawingMarks,
  drawingScales,
  modelReads,
} from "../drizzle/schema";
import {
  db,
} from "../server/db";
import {
  caller,
  check,
  rejects,
} from "./drawings-safe-smoke-lib";

export async function bulkChecks({
  A,
  d,
  fixtureSheetIds,
  foreignSeqId,
  L,
  marker,
  otherPid,
  pid,
  r0,
  rfiApp,
  S,
  second,
  seqId,
  set,
  sheet,
  start,
  today,
  V,
}: {
  A: ReturnType<typeof caller>;
  d: Awaited<ReturnType<typeof db>>;
  fixtureSheetIds: number[];
  foreignSeqId: number;
  L: ReturnType<typeof caller>;
  marker: string;
  otherPid: number;
  pid: number;
  r0: {
    url: string | null;
    previewUrl: string | null;
    number: number;
    description: string | null;
    id: number;
    state: string;
    createdBy: number | null;
    createdAt: Date;
    source: string | null;
    notes: string | null;
    fileName: string | null;
    mimeType: string | null;
    revDate: string | null;
    readVia: string | null;
    sheetId: number;
    fileKey: string | null;
    size: number | null;
    checkedBy: number | null;
    checkedAt: Date | null;
    issuedBy: number | null;
    issuedAt: string | null;
    previewKey: string | null;
  };
  rfiApp: {
    id: number;
    key: string;
    name: string;
    pluralName: string;
    description: string | null;
    numberPrefix: string;
    color: string;
    icon: string;
    scope: string;
    allowTimeLogging: boolean;
    scoreFormula: string | null;
    dueDateLabel: string;
    config: import("../drizzle/schema/time").WfAppConfig | null;
    sortOrder: number;
    isActive: boolean;
    createdAt: Date;
  };
  S: ReturnType<typeof caller>;
  second: { id: number };
  seqId: number;
  set: { id: number };
  sheet: { id: number };
  start: {
    id: number;
    appId: number;
    name: string;
    category: string;
    color: string;
    sortOrder: number;
  };
  today: string;
  V: ReturnType<typeof caller>;
}) {
  let reg!: Awaited<
    ReturnType<ReturnType<typeof caller>["drawings"]["register"]>
  >;

  // Bulk edit/review/delete operate exclusively on this run's temporary fixtures.
  const bulk1 = await S.drawings.saveSheet({
    projectId: pid,
    setId: set.id,
    sequenceTaskId: seqId,
    sheetNumber: "B-101",
    title: "TEMP bulk review one",
  });
  const bulk2 = await S.drawings.saveSheet({
    projectId: pid,
    setId: set.id,
    sheetNumber: "B-102",
    title: "TEMP bulk review two",
  });
  const bulk3 = await S.drawings.saveSheet({
    projectId: pid,
    sheetNumber: "B-103",
    title: "TEMP bulk submit",
  });
  const foreign = await A.drawings.saveSheet({
    projectId: otherPid,
    sheetNumber: "B-FOREIGN",
    title: "TEMP other-job bulk guard",
  });
  fixtureSheetIds.push(bulk1.id, bulk2.id, bulk3.id, foreign.id);
  const foreignSet = await A.drawings.saveSet({
    projectId: otherPid,
    number: "FOREIGN",
    name: "TEMP foreign set",
    kind: "erection",
  });
  const ids = [bulk1.id, bulk2.id, bulk3.id];
  await rejects(
    "viewer cannot bulk edit",
    () =>
      V.drawings.bulkEdit({
        projectId: pid,
        sheetIds: ids,
        patch: { ballInCourt: "GC" },
      }),
    /document\.upload/
  );
  await rejects(
    "viewer cannot bulk review",
    () =>
      V.drawings.bulkAction({
        projectId: pid,
        action: "hold",
        items: ids.map(sheetId => ({ sheetId })),
      }),
    /document\.upload/
  );
  await rejects(
    "viewer cannot bulk delete",
    () =>
      V.drawings.bulkRemove({
        projectId: pid,
        sheetIds: ids,
        confirm: "DELETE",
      }),
    /document\.upload/
  );
  await rejects(
    "Logs-only cannot bulk edit",
    () =>
      L.drawings.bulkEdit({
        projectId: pid,
        sheetIds: ids,
        patch: { ballInCourt: "GC" },
      }),
    /Logs and Timesheets/
  );
  await rejects(
    "bulk edit rejects a foreign-job sheet before any write",
    () =>
      A.drawings.bulkEdit({
        projectId: pid,
        sheetIds: [bulk1.id, foreign.id],
        patch: { ballInCourt: "Architect" },
      }),
    /Sheet on this job/
  );
  await rejects(
    "bulk review rejects foreign-job sheets before any write",
    () =>
      A.drawings.bulkAction({
        projectId: pid,
        action: "hold",
        items: [{ sheetId: bulk1.id }, { sheetId: foreign.id }],
      }),
    /Sheet on this job/
  );
  await rejects(
    "bulk delete rejects foreign-job sheets before any write",
    () =>
      A.drawings.bulkRemove({
        projectId: pid,
        sheetIds: [bulk1.id, foreign.id],
        confirm: "DELETE",
      }),
    /Sheet on this job/
  );
  await rejects(
    "bulk edit validates set job",
    () =>
      A.drawings.bulkEdit({
        projectId: pid,
        sheetIds: ids,
        patch: { setId: foreignSet.id },
      }),
    /Drawing set on this job/
  );
  await rejects(
    "bulk edit validates sequence job",
    () =>
      A.drawings.bulkEdit({
        projectId: pid,
        sheetIds: ids,
        patch: { sequenceTaskId: foreignSeqId },
      }),
    /sequence on this job/
  );
  await rejects(
    "bulk edit rejects an empty patch",
    () => A.drawings.bulkEdit({ projectId: pid, sheetIds: ids, patch: {} }),
    /at least one field/
  );
  await rejects(
    "bulk edit rejects duplicate sheet IDs",
    () =>
      A.drawings.bulkEdit({
        projectId: pid,
        sheetIds: [bulk1.id, bulk1.id],
        patch: { ballInCourt: "GC" },
      }),
    /only once/
  );
  await rejects(
    "bulk delete requires the exact confirmation",
    () =>
      A.drawings.bulkRemove({
        projectId: pid,
        sheetIds: ids,
        confirm: "wrong" as "DELETE",
      }),
    /DELETE/
  );
  const oversized = Array.from({ length: 501 }, (_, i) => i + 1);
  await rejects(
    "bulk edit is capped at 500",
    () =>
      A.drawings.bulkEdit({
        projectId: pid,
        sheetIds: oversized,
        patch: { ballInCourt: "GC" },
      }),
    /500/
  );
  await rejects(
    "bulk review is capped at 500",
    () =>
      A.drawings.bulkAction({
        projectId: pid,
        action: "hold",
        items: oversized.map(sheetId => ({ sheetId })),
      }),
    /500/
  );
  await rejects(
    "bulk delete is capped at 500",
    () =>
      A.drawings.bulkRemove({
        projectId: pid,
        sheetIds: oversized,
        confirm: "DELETE",
      }),
    /500/
  );
  reg = await A.drawings.register({ projectId: pid });
  check(
    "ownership failures leave the valid selected sheet unchanged",
    reg.sheets.find(s => s.id === bulk1.id)?.ballInCourt === "Detailer" &&
      reg.sheets.find(s => s.id === bulk1.id)?.status === "DET"
  );
  const fieldEdit = await S.drawings.bulkEdit({
    projectId: pid,
    sheetIds: ids,
    patch: { ballInCourt: "EOR" },
  });
  reg = await A.drawings.register({ projectId: pid });
  const b1 = reg.sheets.find(s => s.id === bulk1.id)!;
  check(
    "bulk patch changes only provided fields for an uploader",
    fieldEdit.done === 3 &&
      !fieldEdit.skipped.length &&
      b1.ballInCourt === "EOR" &&
      b1.setId === set.id &&
      b1.sequenceTaskId === seqId &&
      b1.title === "TEMP bulk review one" &&
      b1.status === "DET"
  );
  const links = await S.drawings.bulkEdit({
    projectId: pid,
    sheetIds: [bulk2.id, bulk3.id],
    patch: { setId: set.id, sequenceTaskId: seqId },
  });
  check(
    "bulk edit accepts set and erection sequence on this job",
    links.done === 2
  );
  const clearLinks = await S.drawings.bulkEdit({
    projectId: pid,
    sheetIds: [bulk2.id, bulk3.id],
    patch: { setId: null, sequenceTaskId: null },
  });
  reg = await A.drawings.register({ projectId: pid });
  check(
    "explicit null clears links without changing other fields",
    clearLinks.done === 2 &&
      reg.sheets
        .filter(s => [bulk2.id, bulk3.id].includes(s.id))
        .every(
          s =>
            s.setId === null &&
            s.sequenceTaskId === null &&
            s.ballInCourt === "EOR"
        )
  );
  const dateEdit = await S.drawings.bulkEdit({
    projectId: pid,
    sheetIds: [sheet.id, bulk1.id],
    patch: { sentDate: null },
  });
  check(
    "bulk edit skips incompatible review dates per sheet",
    dateEdit.done === 1 &&
      dateEdit.skipped[0]?.sheetId === sheet.id &&
      /sent date/.test(dateEdit.skipped[0].why)
  );
  const futureDates = await S.drawings.bulkEdit({
    projectId: pid,
    sheetIds: ids,
    patch: { sentDate: "9999-01-01" },
  });
  check(
    "bulk edit rejects future dates without changing sheets",
    futureDates.done === 0 && futureDates.skipped.length === 3
  );
  reg = await A.drawings.register({ projectId: pid });
  const revisionItems = reg.sheets
    .filter(s => ids.includes(s.id))
    .map(s => ({ sheetId: s.id, revisionId: s.revs[0].id }));
  await A.drawings.bulk({
    projectId: pid,
    items: revisionItems,
    step: "signoff",
  });
  await A.drawings.bulk({
    projectId: pid,
    items: revisionItems,
    step: "issue",
  });
  reg = await A.drawings.register({ projectId: pid });
  const observed = ids.map(sheetId => ({
    sheetId,
    expectedRevisionId: reg.sheets
      .find(s => s.id === sheetId)!
      .revs.find(r => r.state === "issued")!.id,
  }));
  const staleReview = await S.drawings.bulkAction({
    projectId: pid,
    action: "approve",
    items: [
      { sheetId: bulk1.id, expectedRevisionId: r0.id },
      { sheetId: bulk2.id },
    ],
  });
  check(
    "bulk review skips stale and missing observed revision IDs",
    staleReview.done === 0 &&
      staleReview.skipped.length === 2 &&
      staleReview.skipped.every(s => /revision.*changed/.test(s.why))
  );
  const approved = await S.drawings.bulkAction({
    projectId: pid,
    action: "approve",
    items: [observed[0]],
  });
  const revised = await S.drawings.bulkAction({
    projectId: pid,
    action: "revise",
    items: [observed[1]],
  });
  const mixedReview = await S.drawings.bulkAction({
    projectId: pid,
    action: "approve",
    items: [observed[0], observed[2]],
  });
  check(
    "bulk approve and revise use the single-sheet rules and skip unavailable actions",
    approved.done === 1 &&
      revised.done === 1 &&
      mixedReview.done === 1 &&
      mixedReview.skipped[0]?.sheetId === bulk1.id &&
      /not available/.test(mixedReview.skipped[0].why)
  );
  await d
    .update(drawingSheets)
    .set({ status: "DET", sentDate: null, returnedDate: null })
    .where(eq(drawingSheets.id, bulk3.id));
  const submitted = await S.drawings.bulkAction({
    projectId: pid,
    action: "submit",
    items: [{ sheetId: bulk3.id }, { sheetId: second.id }],
  });
  check(
    "bulk submit succeeds for issued sheets and explains pending drafts",
    submitted.done === 1 &&
      submitted.skipped[0]?.sheetId === second.id &&
      /Sign off and issue/.test(submitted.skipped[0].why)
  );
  const [{ id: bulkRfi }] = await d
    .insert(wfItems)
    .values({
      appId: rfiApp.id,
      projectId: pid,
      number: 2,
      title: "TEMP bulk hold",
      stateId: start.id,
    })
    .$returningId();
  const [{ id: foreignRfi }] = await d
    .insert(wfItems)
    .values({
      appId: rfiApp.id,
      projectId: otherPid,
      number: 1,
      title: "TEMP foreign bulk hold",
      stateId: start.id,
    })
    .$returningId();
  const badRfi = await S.drawings.bulkAction({
    projectId: pid,
    action: "hold",
    items: ids.map(sheetId => ({ sheetId })),
    holdRfiId: foreignRfi,
  });
  check(
    "bulk hold refuses a foreign-job RFI per sheet",
    badRfi.done === 0 && badRfi.skipped.length === 3
  );
  const holdBulk = await S.drawings.bulkAction({
    projectId: pid,
    action: "hold",
    items: ids.map(sheetId => ({ sheetId })),
    holdRfiId: bulkRfi,
    holdReason: "TEMP shared reason",
  });
  reg = await A.drawings.register({ projectId: pid });
  check(
    "bulk holds record the same RFI and reason on every sheet",
    holdBulk.done === 3 &&
      reg.sheets
        .filter(s => ids.includes(s.id))
        .every(
          s =>
            s.status === "HOLD" &&
            s.holdRfiId === bulkRfi &&
            s.holdReason === "TEMP shared reason"
        )
  );
  const heldRelease = await S.drawings.bulkAction({
    projectId: pid,
    action: "release",
    items: ids.map(sheetId => ({ sheetId })),
  });
  check(
    "bulk release skips sheets held by an open RFI",
    heldRelease.done === 0 &&
      heldRelease.skipped.length === 3 &&
      heldRelease.skipped.every(s => /close the RFI/.test(s.why))
  );
  await d
    .update(drawingSheets)
    .set({ holdRfiId: 99999999 })
    .where(eq(drawingSheets.id, bulk1.id));
  const missingRelease = await S.drawings.bulkAction({
    projectId: pid,
    action: "release",
    items: [{ sheetId: bulk1.id }],
  });
  check(
    "bulk release fails closed when its holding RFI is missing",
    missingRelease.done === 0 && /missing/.test(missingRelease.skipped[0]?.why)
  );
  await d
    .update(drawingSheets)
    .set({ holdRfiId: bulkRfi })
    .where(eq(drawingSheets.id, bulk1.id));
  await d
    .update(wfItems)
    .set({ closedAt: new Date() })
    .where(eq(wfItems.id, bulkRfi));
  const releasedBulk = await S.drawings.bulkAction({
    projectId: pid,
    action: "release",
    items: ids.map(sheetId => ({ sheetId })),
  });
  reg = await A.drawings.register({ projectId: pid });
  check(
    "bulk release restores each sheet's prior status",
    releasedBulk.done === 3 &&
      reg.sheets.find(s => s.id === bulk1.id)?.status === "REL" &&
      reg.sheets.find(s => s.id === bulk2.id)?.status === "RR" &&
      reg.sheets.find(s => s.id === bulk3.id)?.status === "REV"
  );
  check(
    "bulk actions emit the same per-sheet activity summaries",
    (await A.drawings.history({ kind: "drawingSheet", id: bulk1.id })).some(
      h => h.action === "hold" && h.summary.includes("TEMP shared reason")
    )
  );
  const bulkIssue = await A.drawings.recordIssue({
    setId: set.id,
    purpose: "For erection",
    issueDate: today,
  });
  check(
    "a temporary bulk-approved sheet can be recorded on a set issue",
    bulkIssue.recorded === 1
  );
  await A.drawings.saveMark({
    sheetId: bulk2.id,
    rev: 0,
    page: 1,
    kind: "note",
    points: [[0.5, 0.5]],
    note: "TEMP delete verification",
  });
  await A.drawings.setScale({
    sheetId: bulk2.id,
    rev: 0,
    page: 1,
    feetPerWidth: 200,
  });
  await d.insert(modelReads).values({
    projectId: pid,
    sheetId: bulk2.id,
    rev: 0,
    page: 1,
    data: { verification: marker },
  });
  const removeBulk = await S.drawings.bulkRemove({
    projectId: pid,
    sheetIds: [sheet.id, bulk2.id],
    confirm: "DELETE",
  });
  check(
    "bulk delete allows unissued-in-set sheets but skips editor-only issue evidence",
    removeBulk.done === 1 &&
      removeBulk.skipped[0]?.sheetId === sheet.id &&
      /only an editor/.test(removeBulk.skipped[0].why)
  );
  check(
    "bulk delete removes revisions, marks, scales and model reads",
    (
      await d
        .select()
        .from(drawingRevisions)
        .where(eq(drawingRevisions.sheetId, bulk2.id))
    ).length === 0 &&
      (
        await d
          .select()
          .from(drawingMarks)
          .where(eq(drawingMarks.sheetId, bulk2.id))
      ).length === 0 &&
      (
        await d
          .select()
          .from(drawingScales)
          .where(eq(drawingScales.sheetId, bulk2.id))
      ).length === 0 &&
      (
        await d
          .select()
          .from(modelReads)
          .where(eq(modelReads.sheetId, bulk2.id))
      ).length === 0
  );
  const adminDelete = await A.drawings.bulkRemove({
    projectId: pid,
    sheetIds: [bulk1.id, bulk3.id],
    confirm: "DELETE",
  });
  check(
    "bulk delete removes remaining selected fixtures",
    adminDelete.done === 2 &&
      !(await A.drawings.register({ projectId: pid })).sheets.some(s =>
        ids.includes(s.id)
      )
  );
  check(
    "editor bulk delete retains historical set issue evidence",
    (await A.drawings.register({ projectId: pid })).issues.some(i =>
      (i.sheets ?? []).some(s => s.sheetId === bulk1.id)
    )
  );
}
