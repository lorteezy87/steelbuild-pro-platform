/**
 * Is the AI daily report draft saving the foreman time? Each draft's lines are stored; on Save the draft is
 * linked to the report, and at the report's first submit the submitted lines are compared with the draft.
 * The headline number is the share of submitted drafts whose hours went in as the AI drafted them.
 */
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import {
  type AiDraftLines,
  type AiDraftOutcome,
  dailyAiDrafts,
  dailyReportCrew,
  dailyReportEquipment,
  dailyReportProgress,
} from "../../../drizzle/schema";
import { db } from "../../db";

const same = (a: number, b: number) => Math.abs(a - b) < 0.01;

/** The lines of a draft worth comparing later: hours, equipment hours, tons and pieces. */
export function draftLines(draft: {
  crew: Array<{ userId: number; stHours: number; otHours: number }>;
  equipment: Array<{
    equipmentId: number;
    operatingHours: number;
    standbyHours: number;
  }>;
  progress: Array<{ taskId: number; tons: number; pieces: number }>;
}): AiDraftLines {
  return {
    crew: draft.crew.map(c => ({
      userId: c.userId,
      stHours: c.stHours,
      otHours: c.otHours,
    })),
    equipment: draft.equipment.map(e => ({
      equipmentId: e.equipmentId,
      operatingHours: e.operatingHours,
      standbyHours: e.standbyHours,
    })),
    progress: draft.progress.map(p => ({
      taskId: p.taskId,
      tons: p.tons,
      pieces: p.pieces,
    })),
  };
}

/**
 * Compare the AI's lines with the submitted ones. A drafted line counts as changed if its numbers differ or
 * it was removed; a submitted line the AI didn't draft counts as added (someone the AI missed, say).
 */
export function compareDraft(drafted: AiDraftLines, submitted: AiDraftLines) {
  let crewChanged = 0,
    crewRemoved = 0,
    equipmentChanged = 0,
    progressChanged = 0;
  for (const c of drafted.crew) {
    const s = submitted.crew.filter(x => x.userId === c.userId);
    if (!s.length) crewRemoved++;
    else if (
      s.length > 1 ||
      !same(s[0].stHours, c.stHours) ||
      !same(s[0].otHours, c.otHours)
    )
      crewChanged++;
  }
  for (const e of drafted.equipment) {
    const s = submitted.equipment.find(x => x.equipmentId === e.equipmentId);
    if (
      !s ||
      !same(s.operatingHours, e.operatingHours) ||
      !same(s.standbyHours, e.standbyHours)
    )
      equipmentChanged++;
  }
  for (const p of drafted.progress) {
    const s = submitted.progress.find(x => x.taskId === p.taskId);
    if (!s || !same(s.tons, p.tons) || s.pieces !== p.pieces) progressChanged++;
  }
  const linesAdded =
    submitted.crew.filter(x => !drafted.crew.some(c => c.userId === x.userId))
      .length +
    submitted.equipment.filter(
      x => !drafted.equipment.some(e => e.equipmentId === x.equipmentId)
    ).length +
    submitted.progress.filter(
      x => !drafted.progress.some(p => p.taskId === x.taskId)
    ).length;
  const outcome: AiDraftOutcome = {
    crewChanged,
    crewRemoved,
    equipmentChanged,
    progressChanged,
    linesAdded,
  };
  return {
    outcome,
    // Only drafts that proposed something can keep it.
    hoursKept: drafted.crew.length
      ? crewChanged === 0 && crewRemoved === 0
      : null,
    tonsKept: drafted.progress.length ? progressChanged === 0 : null,
  };
}

/** Tie a draft to the report it was saved into. Only the person's own draft, on the same job, once. */
export async function linkDraft(
  draftId: number,
  reportId: number,
  projectId: number,
  userId: number
) {
  await (
    await db()
  )
    .update(dailyAiDrafts)
    .set({ reportId })
    .where(
      and(
        eq(dailyAiDrafts.id, draftId),
        eq(dailyAiDrafts.projectId, projectId),
        eq(dailyAiDrafts.userId, userId),
        isNull(dailyAiDrafts.reportId)
      )
    );
}

/** At a report's first submit, score the latest draft linked to it. Later submits (after a reopen) don't count. */
export async function scoreDraftOnSubmit(reportId: number) {
  const d = await db();
  const [draft] = await d
    .select({ id: dailyAiDrafts.id, lines: dailyAiDrafts.lines })
    .from(dailyAiDrafts)
    .where(eq(dailyAiDrafts.reportId, reportId))
    .orderBy(desc(dailyAiDrafts.id))
    .limit(1);
  if (!draft) return;
  const [crew, equipment, progress] = await Promise.all([
    d
      .select({
        userId: dailyReportCrew.userId,
        stHours: dailyReportCrew.stHours,
        otHours: dailyReportCrew.otHours,
      })
      .from(dailyReportCrew)
      .where(eq(dailyReportCrew.reportId, reportId)),
    d
      .select({
        equipmentId: dailyReportEquipment.equipmentId,
        operatingHours: dailyReportEquipment.operatingHours,
        standbyHours: dailyReportEquipment.standbyHours,
      })
      .from(dailyReportEquipment)
      .where(eq(dailyReportEquipment.reportId, reportId)),
    d
      .select({
        taskId: dailyReportProgress.taskId,
        tons: dailyReportProgress.tons,
        pieces: dailyReportProgress.pieces,
      })
      .from(dailyReportProgress)
      .where(eq(dailyReportProgress.reportId, reportId)),
  ]);
  const scored = compareDraft(draft.lines, {
    crew: crew.map(c => ({
      // A line typed by name (no roster person) can't match a drafted line: it counts as added.
      userId: c.userId ?? -1,
      stHours: Number(c.stHours),
      otHours: Number(c.otHours),
    })),
    equipment: equipment.map(e => ({
      equipmentId: e.equipmentId,
      operatingHours: Number(e.operatingHours),
      standbyHours: Number(e.standbyHours),
    })),
    progress: progress.map(p => ({
      taskId: p.taskId,
      tons: Number(p.tons),
      pieces: Number(p.pieces),
    })),
  });
  await d
    .update(dailyAiDrafts)
    .set({ submittedAt: new Date(), ...scored })
    .where(
      and(eq(dailyAiDrafts.id, draft.id), isNull(dailyAiDrafts.submittedAt))
    );
}

/** How the job's AI drafts did over the last `days` days. */
export async function draftStats(projectId: number, days = 90) {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await (
    await db()
  )
    .select({
      reportId: dailyAiDrafts.reportId,
      submittedAt: dailyAiDrafts.submittedAt,
      hoursKept: dailyAiDrafts.hoursKept,
      tonsKept: dailyAiDrafts.tonsKept,
      outcome: dailyAiDrafts.outcome,
      costUsd: dailyAiDrafts.costUsd,
    })
    .from(dailyAiDrafts)
    .where(
      and(
        eq(dailyAiDrafts.projectId, projectId),
        gte(dailyAiDrafts.createdAt, since)
      )
    );
  const submitted = rows.filter(r => r.submittedAt);
  const withHours = submitted.filter(r => r.hoursKept !== null);
  const withTons = submitted.filter(r => r.tonsKept !== null);
  return {
    days,
    drafts: rows.length,
    saved: rows.filter(r => r.reportId).length,
    submitted: submitted.length,
    hoursScored: withHours.length,
    hoursKept: withHours.filter(r => r.hoursKept).length,
    tonsScored: withTons.length,
    tonsKept: withTons.filter(r => r.tonsKept).length,
    linesAdded: submitted.reduce((n, r) => n + (r.outcome?.linesAdded ?? 0), 0),
    costUsd: Math.round(rows.reduce((n, r) => n + r.costUsd, 0) * 100) / 100,
  };
}
