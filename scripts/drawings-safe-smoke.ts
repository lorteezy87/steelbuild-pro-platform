/**
 * Safe integration check: creates dedicated temporary jobs/users, never demo data,
 * never edits an existing job, and removes only its own fixtures in finally.
 * Explicit invocation: pnpm exec tsx scripts/drawings-safe-smoke.ts --run
 * A tiny verification PDF is uploaded to exercise durable storage. Record cleanup
 * does not physically delete that object (the runtime has no storage delete API).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  drawingRevisions,
  drawingSheets,
  projects,
  tasks,
  users,
  roleAssignments,
  securityRoles,
  wfApps,
  wfStates,
  wfItems,
  drawingMarks,
  drawingScales,
  modelReads,
} from "../drizzle/schema";
import { db } from "../server/db";
import { orgToday } from "../server/services/calendars";
import { storageGetSignedUrl } from "../server/storage";
import {
  caller,
  passed,
  check,
  rejects,
  verificationPdf,
} from "./drawings-safe-smoke-lib";
import { bulkChecks } from "./drawings-safe-smoke-bulk";

async function main() {
  if (!process.argv.includes("--run"))
    throw new Error("Pass --run to create dedicated verification fixtures.");
  const d = await db();
  const [admin] = await d
    .select()
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)))
    .limit(1);
  if (!admin)
    throw new Error(
      "An existing active admin is required; this script never creates an admin account."
    );
  const A = caller(admin);
  const marker = `DRAW-CHECK-${randomUUID().slice(0, 8)}`;
  const jobIds: number[] = [];
  const userIds: number[] = [];
  const fixtureSheetIds: number[] = [];
  const today = await orgToday();
  try {
    for (let i = 0; i < 2; i++) {
      const [{ id }] = await d
        .insert(projects)
        .values({
          code: `${marker}-${i}`,
          name: `${marker} TEMPORARY verification job`,
          state: "draft",
          startDate: today,
        })
        .$returningId();
      jobIds.push(id);
    }
    const [pid, otherPid] = jobIds;
    const [{ id: seqId }] = await d
      .insert(tasks)
      .values({
        projectId: pid,
        kind: "sequence",
        name: "Verification sequence",
        wbs: "1",
        startDate: today,
      })
      .$returningId();
    const [{ id: foreignSeqId }] = await d
      .insert(tasks)
      .values({
        projectId: otherPid,
        kind: "sequence",
        name: "Foreign verification sequence",
      })
      .$returningId();
    async function testUser(tier: string, roleKey: string) {
      const [{ id }] = await d
        .insert(users)
        .values({
          openId: `local:${marker}-${tier}-${roleKey}`,
          name: `TEMP ${marker} ${tier}`,
          role: "user",
          accessType: tier,
          loginMethod: "test",
        })
        .$returningId();
      userIds.push(id);
      const [role] = await d
        .select()
        .from(securityRoles)
        .where(eq(securityRoles.key, roleKey))
        .limit(1);
      assert.ok(role, `Missing role ${roleKey}`);
      await d.insert(roleAssignments).values({
        userId: id,
        roleId: role.id,
        scopeType: "project",
        scopeId: pid,
      });
      const [user] = await d.select().from(users).where(eq(users.id, id));
      return caller(user);
    }
    const S = await testUser("team_member", "superintendent");
    const V = await testUser("team_member", "viewer");
    const L = await testUser("app_only", "project_manager");
    check(
      "register is empty on the isolated job",
      (await A.drawings.register({ projectId: pid })).sheets.length === 0
    );
    await rejects(
      "Logs-only cannot read drawings",
      () => L.drawings.register({ projectId: pid }),
      /Logs and Timesheets/
    );
    await rejects(
      "viewer cannot edit drawings",
      () =>
        V.drawings.saveSheet({
          projectId: pid,
          sheetNumber: "E-101",
          title: "Test",
        }),
      /document\.upload/
    );
    await rejects(
      "superintendent cannot create sets",
      () =>
        S.drawings.saveSet({
          projectId: pid,
          number: "E-SET-1",
          name: "Test",
          kind: "erection",
        }),
      /project\.edit/
    );
    const set = await A.drawings.saveSet({
      projectId: pid,
      number: "E-SET-1",
      name: "Verification set",
      kind: "erection",
    });
    await rejects(
      "duplicate set numbers are rejected",
      () =>
        A.drawings.saveSet({
          projectId: pid,
          number: "e-set-1",
          name: "Test",
          kind: "erection",
        }),
      /already exists/
    );
    const pdf = verificationPdf();
    const sheet = await S.drawings.saveSheet({
      projectId: pid,
      setId: set.id,
      sheetNumber: "E-101",
      title: "Verification drawing",
      sequenceTaskId: seqId,
      file: {
        fileName: `${marker}.pdf`,
        mimeType: "application/pdf",
        base64: pdf.toString("base64"),
      },
    });
    fixtureSheetIds.push(sheet.id);
    const second = await A.drawings.saveSheet({
      projectId: pid,
      setId: set.id,
      sheetNumber: "E-102",
      title: "Unreleased verification sheet",
    });
    fixtureSheetIds.push(second.id);
    await rejects(
      "duplicate normalized sheet numbers are rejected",
      () =>
        A.drawings.saveSheet({
          projectId: pid,
          sheetNumber: "e–101",
          title: "Duplicate",
        }),
      /already exists|Reads as/
    );
    await rejects(
      "cross-job sequence links are rejected",
      () =>
        A.drawings.saveSheet({
          projectId: pid,
          sheetNumber: "E-103",
          title: "Bad link",
          sequenceTaskId: foreignSeqId,
        }),
      /sequence on this job/
    );
    let reg = await A.drawings.register({ projectId: pid });
    const current = () => reg.sheets.find(x => x.id === sheet.id)!;
    const r0 = current().revs[0];
    check(
      "sheet starts with a draft revision",
      current().status === "DET" && r0.state === "draft"
    );
    // Files live in durable project storage (fileKey); the browser gets the same-origin, access-checked stream URL.
    check(
      "drawing uses durable storage behind the access-checked file URL",
      !!r0.fileKey && r0.url === `/api/drawings/rev/${r0.id}/pdf`
    );
    const signed = await storageGetSignedUrl(r0.fileKey!);
    const download = await fetch(signed);
    check(
      "uploaded PDF downloads byte-for-byte",
      download.ok && Buffer.from(await download.arrayBuffer()).equals(pdf)
    );
    await rejects(
      "draft cannot be issued before sign-off",
      () => A.drawings.issueRevision({ revisionId: r0.id }),
      /Sign off/
    );
    await S.drawings.signOff({ revisionId: r0.id });
    await S.drawings.issueRevision({ revisionId: r0.id });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "issuing submits the drawing for review",
      current().status === "REV" &&
        current().currentRev === 0 &&
        current().sentDate === today
    );
    await rejects(
      "issued drawing file cannot be replaced",
      () =>
        A.drawings.attachFile({
          revisionId: r0.id,
          file: {
            fileName: "replacement.pdf",
            mimeType: "application/pdf",
            base64: pdf.toString("base64"),
          },
        }),
      /start a new revision/
    );
    await A.drawings.action({
      id: sheet.id,
      action: "approve",
      expectedRevisionId: current().revs.find(r => r.state === "issued")!.id,
    });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "recorded review approval releases the sheet",
      current().status === "REL"
    );
    const issue = await A.drawings.recordIssue({
      setId: set.id,
      purpose: "For erection",
      issueDate: today,
    });
    check(
      "erection issue includes only released sheets",
      issue.recorded === 1 && issue.skipped.some(x => x.sheet === "E-102")
    );
    await rejects(
      "issued sheet cannot be deleted by uploader only",
      () => S.drawings.removeSheet({ id: sheet.id }),
      /only an editor/
    );
    const [rfiApp] = await d.select().from(wfApps).where(eq(wfApps.key, "rfi"));
    const [start] = await d
      .select()
      .from(wfStates)
      .where(and(eq(wfStates.appId, rfiApp.id), eq(wfStates.category, "start")))
      .limit(1);
    const [{ id: rfiId }] = await d
      .insert(wfItems)
      .values({
        appId: rfiApp.id,
        projectId: pid,
        number: 1,
        title: "TEMP drawing hold",
        stateId: start.id,
      })
      .$returningId();
    await A.drawings.action({
      id: sheet.id,
      action: "hold",
      holdRfiId: rfiId,
      holdReason: "Verification only",
    });
    await rejects(
      "open RFI blocks hold release",
      () => A.drawings.action({ id: sheet.id, action: "release" }),
      /close the RFI/
    );
    await rejects(
      "holding RFI cannot be deleted",
      () => A.wf.remove({ id: rfiId }),
      /hold|drawing/i
    );
    await d
      .update(drawingSheets)
      .set({ holdRfiId: 99999999 })
      .where(eq(drawingSheets.id, sheet.id));
    await rejects(
      "missing holding RFI fails closed",
      () => A.drawings.action({ id: sheet.id, action: "release" }),
      /missing|not found|resolve|unavailable/i
    );
    await d
      .update(drawingSheets)
      .set({ holdRfiId: rfiId })
      .where(eq(drawingSheets.id, sheet.id));
    await A.drawings.startRevision({ sheetId: sheet.id });
    reg = await A.drawings.register({ projectId: pid });
    const r1 = current().revs.find(r => r.number === 1)!;
    await A.drawings.signOff({ revisionId: r1.id });
    await A.drawings.issueRevision({ revisionId: r1.id });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "new revision supersedes old while maintaining hold",
      current().status === "HOLD" &&
        current().holdFrom === "REV" &&
        current().revs.find(r => r.id === r0.id)?.state === "superseded"
    );
    await d
      .update(wfItems)
      .set({ closedAt: new Date() })
      .where(eq(wfItems.id, rfiId));
    await A.drawings.action({ id: sheet.id, action: "release" });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "closing own RFI releases hold back to review",
      current().status === "REV" && current().holdRfiId === null
    );
    await rejects(
      "stale approval cannot release a newer revision",
      () =>
        A.drawings.action({
          id: sheet.id,
          action: "approve",
          expectedRevisionId: r0.id,
        }),
      /revision|review|changed/i
    );
    await rejects(
      "approval without an observed revision fails closed",
      () => A.drawings.action({ id: sheet.id, action: "approve" }),
      /revision|review|reload/i
    );
    await A.drawings.action({
      id: sheet.id,
      action: "approve",
      expectedRevisionId: current().revs.find(r => r.state === "issued")!.id,
    });
    await A.drawings.startRevision({ sheetId: sheet.id });
    reg = await A.drawings.register({ projectId: pid });
    const r2 = current().revs.find(r => r.number === 2)!;
    await A.drawings.signOff({ revisionId: r2.id });
    const race = await Promise.allSettled([
      A.drawings.issueRevision({ revisionId: r2.id }),
      A.drawings.issueRevision({ revisionId: r2.id }),
    ]);
    check(
      "concurrent double issue has one winner",
      race.filter(r => r.status === "fulfilled").length === 1
    );
    const issued = await d
      .select()
      .from(drawingRevisions)
      .where(
        and(
          eq(drawingRevisions.sheetId, sheet.id),
          eq(drawingRevisions.state, "issued")
        )
      );
    check(
      "exactly one revision remains current",
      issued.length === 1 && issued[0].id === r2.id
    );
    check(
      "history records revision events",
      (await A.drawings.history({ kind: "drawingSheet", id: sheet.id }))
        .length >= 8
    );
    // Discarded drafts take their markups with them, and bulk actions act only on the revision the user saw.
    await A.drawings.startRevision({ sheetId: sheet.id });
    reg = await A.drawings.register({ projectId: pid });
    const r3 = current().revs.find(r => r.number === 3)!;
    await A.drawings.saveMark({
      sheetId: sheet.id,
      rev: 3,
      page: 1,
      kind: "note",
      points: [[0.5, 0.5]],
      note: "Verification markup",
    });
    check(
      "markup saved on the draft",
      (await A.drawings.marks({ sheetId: sheet.id })).marks.some(
        m => m.rev === 3
      )
    );
    await A.drawings.discardDraft({ revisionId: r3.id });
    check(
      "discarding a draft removes its markups",
      (
        await d
          .select()
          .from(drawingMarks)
          .where(
            and(eq(drawingMarks.sheetId, sheet.id), eq(drawingMarks.rev, 3))
          )
      ).length === 0
    );
    await rejects(
      "markups cannot be saved on a discarded revision",
      () =>
        A.drawings.saveMark({
          sheetId: sheet.id,
          rev: 3,
          page: 1,
          kind: "note",
          points: [[0.5, 0.5]],
        }),
      /no Rev 3/
    );
    await A.drawings.startRevision({ sheetId: sheet.id });
    reg = await A.drawings.register({ projectId: pid });
    const r3b = current().revs.find(
      r => r.number === 3 && r.state === "draft"
    )!;
    check(
      "replacement draft reuses the number without old markups",
      r3b.id !== r3.id &&
        !(await A.drawings.marks({ sheetId: sheet.id })).marks.some(
          m => m.rev === 3
        )
    );
    const staleBulk = await A.drawings.bulk({
      projectId: pid,
      items: [{ sheetId: sheet.id, revisionId: r3.id }],
      step: "signoff",
    });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "bulk sign-off of a discarded revision is refused and the replacement stays a draft",
      staleBulk.done === 0 &&
        staleBulk.skipped.length === 1 &&
        current().revs.find(r => r.id === r3b.id)?.state === "draft"
    );
    const goodBulk = await A.drawings.bulk({
      projectId: pid,
      items: [{ sheetId: sheet.id, revisionId: r3b.id }],
      step: "signoff",
    });
    check(
      "bulk sign-off of the observed revision succeeds",
      goodBulk.done === 1 && goodBulk.skipped.length === 0
    );
    await bulkChecks({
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
    });
    await A.tasks.delete({ id: seqId });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "deleting own sequence unlinks its drawings",
      current().sequenceTaskId === null
    );
    await A.drawings.removeSet({ id: set.id });
    reg = await A.drawings.register({ projectId: pid });
    check(
      "deleting own set preserves sheets but removes issues",
      current().setId === null &&
        reg.issues.length === 0 &&
        reg.sheets.some(x => x.id === second.id)
    );
    console.log(`SUMMARY ${passed} checks passed`);
  } finally {
    for (const id of jobIds) {
      const [project] = await d
        .select()
        .from(projects)
        .where(eq(projects.id, id));
      if (!project) continue;
      assert.ok(
        project.code?.startsWith(marker),
        "Cleanup refused: job is not this run's fixture"
      );
      await A.projects.delete({ id, confirm: project.code! });
    }
    if (userIds.length) {
      await d
        .delete(roleAssignments)
        .where(inArray(roleAssignments.userId, userIds));
      await d.delete(users).where(inArray(users.id, userIds));
    }
    if (jobIds.length) {
      const remaining = await d
        .select()
        .from(drawingSheets)
        .where(inArray(drawingSheets.projectId, jobIds));
      assert.equal(remaining.length, 0, "Temporary drawing fixtures remain");
      assert.equal(
        (await d.select().from(projects).where(inArray(projects.id, jobIds)))
          .length,
        0,
        "Temporary jobs remain"
      );
      assert.equal(
        (await d.select().from(tasks).where(inArray(tasks.projectId, jobIds)))
          .length,
        0,
        "Temporary tasks remain"
      );
      assert.equal(
        (
          await d
            .select()
            .from(wfItems)
            .where(inArray(wfItems.projectId, jobIds))
        ).length,
        0,
        "Temporary RFIs remain"
      );
      assert.equal(
        (
          await d
            .select()
            .from(modelReads)
            .where(inArray(modelReads.projectId, jobIds))
        ).length,
        0,
        "Temporary model reads remain"
      );
    }
    if (fixtureSheetIds.length) {
      assert.equal(
        (
          await d
            .select()
            .from(drawingRevisions)
            .where(inArray(drawingRevisions.sheetId, fixtureSheetIds))
        ).length,
        0,
        "Temporary revisions remain"
      );
      assert.equal(
        (
          await d
            .select()
            .from(drawingMarks)
            .where(inArray(drawingMarks.sheetId, fixtureSheetIds))
        ).length,
        0,
        "Temporary marks remain"
      );
      assert.equal(
        (
          await d
            .select()
            .from(drawingScales)
            .where(inArray(drawingScales.sheetId, fixtureSheetIds))
        ).length,
        0,
        "Temporary scales remain"
      );
    }
    if (userIds.length) {
      assert.equal(
        (await d.select().from(users).where(inArray(users.id, userIds))).length,
        0,
        "Temporary users remain"
      );
      assert.equal(
        (
          await d
            .select()
            .from(roleAssignments)
            .where(inArray(roleAssignments.userId, userIds))
        ).length,
        0,
        "Temporary assignments remain"
      );
    }
    console.log(
      `CLEANUP ${marker}: dedicated jobs ${jobIds.join(", ")}, users ${userIds.join(", ")} and all drawing/RFI/sequence fixtures confirmed gone; existing jobs were not edited`
    );
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  }
);
