import { THRESHOLDS } from "../../../shared/agentRules";
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { drawingReviews, drawingSheets, tasks } from "../../../drizzle/schema";
import { addDays, fmtDay, type AgentFinding } from "../../../shared/agents";
import { SHEET_STATUSES, type SheetStatus } from "../../../shared/drawings";
import type {
  ReviewFinding,
  ReviewedSheet,
} from "../../../shared/drawingReview";
import { listNames, type AgentContext } from "./types";

/** The party most of these sheets wait on ("EOR", "GC"), as the owner of the follow-up. */
export const ballOwner = (rows: { ballInCourt: string | null }[]) => {
  const n = new Map<string, number>();
  for (const r of rows)
    if (r.ballInCourt) n.set(r.ballInCourt, (n.get(r.ballInCourt) ?? 0) + 1);
  const top = Array.from(n).sort((a, b) => b[1] - a[1])[0];
  return top ? { name: top[0] } : undefined;
};

/** Sheets out for approval longer than this are chased. */
export const APPROVAL_DAYS = THRESHOLDS.APPROVAL_DAYS.def;
/** Sequences starting within this many days need every sheet released. */
export const RELEASE_WINDOW_DAYS = THRESHOLDS.RELEASE_WINDOW_DAYS.def;

/**
 * Drawings agent. It reads the drawing register and the drawing reviews; it never runs a review itself (that is
 * the PM's call, and it costs assistant time).
 * - approval: sheets in review with the GC / EOR longer than ten days.
 * - unreleased: a sequence starts within two weeks with sheets not released.
 * - unreviewed: a revision issued since the job's last drawing review read that sheet (jobs that use reviews only).
 * - findings: a finished review has critical or major findings that call for an RFI and none is drafted.
 */
export async function drawingsAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));
  const out: AgentFinding[] = [];

  const sheets = await d
    .select({
      id: drawingSheets.id,
      projectId: drawingSheets.projectId,
      sheetNumber: drawingSheets.sheetNumber,
      title: drawingSheets.title,
      status: drawingSheets.status,
      ballInCourt: drawingSheets.ballInCourt,
      sentDate: drawingSheets.sentDate,
      sequenceTaskId: drawingSheets.sequenceTaskId,
      currentRev: drawingSheets.currentRev,
    })
    .from(drawingSheets)
    .where(inArray(drawingSheets.projectId, jobIds));

  // Out for approval too long, one finding per job.
  const waiting = new Map<number, typeof sheets>();
  for (const s of sheets)
    if (
      s.status === "REV" &&
      s.sentDate &&
      s.sentDate <= addDays(today, -c.t.APPROVAL_DAYS)
    )
      waiting.set(s.projectId, [...(waiting.get(s.projectId) ?? []), s]);
  for (const [projectId, rows] of waiting) {
    const job = byId.get(projectId)!;
    rows.sort((a, b) => a.sentDate!.localeCompare(b.sentDate!));
    out.push({
      rule: "approval",
      subject: `p${projectId}`,
      projectId,
      severity: "medium",
      title: `${rows.length} ${rows.length === 1 ? "sheet" : "sheets"} in review over ${c.t.APPROVAL_DAYS} days`,
      detail: listNames(
        rows.map(r => r.sheetNumber),
        5
      ),
      why:
        `These sheets went out for approval more than ${c.t.APPROVAL_DAYS} days ago and have not come back:\n` +
        rows
          .slice(0, 10)
          .map(
            r =>
              `${r.sheetNumber}${r.title ? ` ${r.title}` : ""}: sent ${fmtDay(r.sentDate)}${r.ballInCourt ? `, ball in court ${r.ballInCourt}` : ""}`
          )
          .join("\n") +
        (rows.length > 10 ? `\n…and ${rows.length - 10} more` : ""),
      link: `/jobs/${projectId}/drawings`,
      needBy: today,
      taskIds: Array.from(
        new Set(
          rows.map(r => r.sequenceTaskId).filter((x): x is number => x != null)
        )
      ),
      owner: ballOwner(rows),
      action: job.managerId
        ? {
            type: "notify",
            userIds: [job.managerId],
            title: `${job.code ?? job.name}: drawings waiting on approval`,
            body: `${rows.length} sheets have been in review more than ${c.t.APPROVAL_DAYS} days: ${listNames(
              rows.map(r => r.sheetNumber),
              8
            )}. Follow up with the reviewer.`,
            link: `/jobs/${projectId}/drawings`,
            label: "Remind the PM",
          }
        : null,
    });
  }

  // Sequences starting soon with sheets not released.
  const seqs = await d
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      name: tasks.name,
      startDate: tasks.startDate,
    })
    .from(tasks)
    .where(
      and(
        inArray(tasks.projectId, jobIds),
        eq(tasks.kind, "sequence"),
        ne(tasks.status, "done"),
        eq(tasks.datesTbd, false),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.RELEASE_WINDOW_DAYS))
      )
    );
  for (const s of seqs) {
    const own = sheets.filter(x => x.sequenceTaskId === s.id);
    const open = own.filter(x => x.status !== "REL");
    if (!open.length) continue;
    const days = Math.round(
      (Date.parse(`${s.startDate}T00:00:00Z`) -
        Date.parse(`${today}T00:00:00Z`)) /
        86_400_000
    );
    out.push({
      rule: "unreleased",
      subject: `t${s.id}`,
      projectId: s.projectId,
      severity: days <= 7 ? "high" : "medium",
      title: `${s.name}: ${open.length} of ${own.length} sheets not released`,
      detail: `Starts ${fmtDay(s.startDate)}`,
      why:
        `${s.name} starts ${fmtDay(s.startDate)}, in ${days} days. These sheets for it are not released:\n` +
        open
          .slice(0, 12)
          .map(
            x =>
              `${x.sheetNumber}: ${SHEET_STATUSES[x.status as SheetStatus] ?? x.status}${x.ballInCourt ? `, ball in court ${x.ballInCourt}` : ""}`
          )
          .join("\n"),
      link: `/jobs/${s.projectId}/drawings`,
      // Fabrication needs released sheets: two weeks out is about the last day to release and still ship.
      needBy:
        addDays(s.startDate!, -c.t.RELEASE_WINDOW_DAYS) < today
          ? today
          : addDays(s.startDate!, -c.t.RELEASE_WINDOW_DAYS),
      taskIds: [s.id],
      owner: ballOwner(open),
    });
  }

  // Drawing reviews: revisions not reviewed, findings with no RFI.
  const reviews = await d
    .select({
      id: drawingReviews.id,
      projectId: drawingReviews.projectId,
      title: drawingReviews.title,
      sheets: drawingReviews.sheets,
      findings: drawingReviews.findings,
      createdAt: drawingReviews.createdAt,
    })
    .from(drawingReviews)
    .where(
      and(
        inArray(drawingReviews.projectId, jobIds),
        eq(drawingReviews.status, "done")
      )
    );
  const reviewedRev = new Map<number, number>();
  const usesReviews = new Set<number>();
  for (const r of reviews) {
    usesReviews.add(r.projectId);
    for (const s of (r.sheets ?? []) as ReviewedSheet[])
      if (s.mode !== "skipped" && s.revision != null)
        reviewedRev.set(
          s.sheetId,
          Math.max(reviewedRev.get(s.sheetId) ?? -1, s.revision)
        );
    const findings = ((r.findings ?? []) as ReviewFinding[]).filter(
      f =>
        f.status === "open" &&
        f.rfi &&
        !f.duplicateOf &&
        (f.severity === "critical" || f.severity === "major")
    );
    if (!findings.length) continue;
    const critical = findings.filter(f => f.severity === "critical").length;
    out.push({
      rule: "findings",
      subject: `r${r.id}`,
      projectId: r.projectId,
      severity: critical ? "high" : "medium",
      title: `${findings.length} review ${findings.length === 1 ? "finding needs" : "findings need"} an RFI`,
      detail: r.title,
      why:
        `The drawing review "${r.title}" (${fmtDay(r.createdAt.toISOString().slice(0, 10))}) found ` +
        `${critical ? `${critical} critical and ` : ""}${findings.length - critical} major ${findings.length === 1 ? "item" : "items"} ` +
        `that only the design team or GC can answer, with no RFI drafted yet:\n` +
        findings
          .slice(0, 10)
          .map(
            f =>
              `${f.severity === "critical" ? "Critical" : "Major"}: ${f.title}${f.locations[0] ? ` (${f.locations[0].sheet}${f.locations[0].where ? `, ${f.locations[0].where}` : ""})` : ""}`
          )
          .join("\n"),
      link: `/jobs/${r.projectId}/drawings`,
      needBy: today,
      action: {
        type: "draft_rfis",
        reviewId: r.id,
        findingIds: findings.map(f => f.id),
        label: `Draft ${findings.length} ${findings.length === 1 ? "RFI" : "RFIs"}`,
      },
      decidePriv: "log.create",
    });
  }
  const unreviewed = new Map<number, typeof sheets>();
  for (const s of sheets)
    if (
      usesReviews.has(s.projectId) &&
      s.currentRev != null &&
      reviewedRev.has(s.id) &&
      s.currentRev > reviewedRev.get(s.id)!
    )
      unreviewed.set(s.projectId, [...(unreviewed.get(s.projectId) ?? []), s]);
  for (const [projectId, rows] of unreviewed)
    out.push({
      rule: "unreviewed",
      subject: `p${projectId}:${rows
        .map(r => `${r.id}.${r.currentRev}`)
        .sort()
        .join(",")}`.slice(0, 100),
      projectId,
      severity: "low",
      title: `${rows.length} ${rows.length === 1 ? "sheet has" : "sheets have"} a new revision since the last review`,
      detail: listNames(
        rows.map(r => `${r.sheetNumber} rev ${r.currentRev}`),
        4
      ),
      why:
        `A drawing review read these sheets at an earlier revision. A newer revision is now issued and has not been reviewed:\n` +
        rows
          .map(
            r =>
              `${r.sheetNumber}: reviewed rev ${reviewedRev.get(r.id)}, current rev ${r.currentRev}`
          )
          .join("\n") +
        `\nRun a drawing review on these sheets from the Drawings tab if the changes matter to erection.`,
      link: `/jobs/${projectId}/drawings`,
    });
  return out;
}
