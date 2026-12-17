import { sharedHosting } from "../../tenancy";
/**
 * Drawing register: sets, sheets, revisions (draft → signed off → issued → superseded), holds and set issues.
 * Rules are in shared/drawings.ts and are enforced here against the database as it is now — the client only uses
 * them to show the actions that will succeed.
 *
 * Privileges: viewing needs project.view; sheets, revisions and holds need document.upload; signing off or issuing a
 * revision, marking a sheet approved, releasing a hold and deleting a sheet need drawing.release (office); drawing sets and
 * recording set issues need project.edit (editors), as does renumbering or deleting a sheet a set issue sent.
 */
import { TRPCError } from "@trpc/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  ISSUE_PURPOSES,
  BALL_IN_COURT,
  SHEET_ACTIONS,
  isReleaseAction,
  applyAction,
  issueEffect,
  pendingRev,
  issuedRev,
  reviewRevisionProblem,
  type SheetAction,
  type SheetPatch,
} from "@shared/drawings";
import {
  drawingMarks,
  drawingRevisions,
  drawingScales,
  modelReads,
  drawingSetIssues,
  drawingSets,
  drawingSheets,
  projects,
  tasks,
  wfApps,
  wfItems,
  type DrawingRevision,
  type DrawingSheet,
} from "../../../drizzle/schema";
import { db, type Db } from "../../db";
import { requireJobModule } from "../../security/guard";
import { orgToday } from "../../services/calendars";
import { logActivity } from "../../services/events";
import { itemLabel } from "../../services/wf";
import { storagePut } from "../../storage";
import { revFileUrl } from "../../drawingFiles";
import { bad, notFound, zDayOpt, zId, zText } from "../_util";
export type Ctx = Parameters<typeof requireJobModule>[0];
export type InvokeOut = {
  sheet?: unknown;
  title?: unknown;
  rev?: unknown;
  revDate?: unknown;
  revDesc?: unknown;
  confidence?: unknown;
};
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const zFile = z.object({
  fileName: zText(255).min(1),
  mimeType: zText(128),
  base64: z.string().min(1),
});
export const zBic = z.enum(BALL_IN_COURT as unknown as [string, ...string[]]);
export const zPurpose = z.enum(
  ISSUE_PURPOSES as unknown as [string, ...string[]]
);
/** What an import (or a new revision) knows about the revision: its page image, revision block and where it came from. */
export const zRevMeta = {
  preview: zFile.optional(),
  /** Small copy of the page image for the thumbnail view. */
  thumb: zFile.optional(),
  revDescription: zText(600).nullable().optional(),
  revDate: zDayOpt,
  source: zText(300).nullable().optional(),
  readVia: z.enum(["pdf", "ai", "ocr", "hand"]).optional(),
};
export const zRect = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().gt(0).max(1),
  h: z.number().gt(0).max(1),
});
export const TB_DEFAULT = {
  sheet: { x: 0.88, y: 0.9, w: 0.11, h: 0.08 },
  title: { x: 0.7, y: 0.8, w: 0.29, h: 0.09 },
  rev: { x: 0.7, y: 0.6, w: 0.29, h: 0.18 },
};
export const MARK_KINDS = [
  "note",
  "cloud",
  "rect",
  "arrow",
  "pen",
  "text",
  "highlight",
  "length",
  "area",
  "count",
] as const;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export const isDup = (e: unknown) => {
  const err = e as {
    code?: string;
    cause?: { code?: string };
    message?: string;
  };
  return (
    err?.code === "ER_DUP_ENTRY" ||
    err?.cause?.code === "ER_DUP_ENTRY" ||
    /Duplicate entry/.test(err?.message ?? "")
  );
};

/** Client MIME/filename is not evidence: classify only supported magic bytes. */
export function drawingImageMime(
  bytes: Uint8Array
): "image/jpeg" | "image/png" | "image/webp" | null {
  const starts = (signature: number[], offset = 0) =>
    signature.every((b, i) => bytes[offset + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return "image/png";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8))
    return "image/webp";
  return null;
}

export function drawingFileMime(bytes: Uint8Array): string {
  if ([0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b))
    return "application/pdf";
  return drawingImageMime(bytes) ?? "application/octet-stream";
}

/** Run against the sheet/revisions read under the job and sheet locks, never a pre-lock snapshot. */
export function bulkRevisionProblem(
  item: { projectId: number; sheetId: number; revisionId: number },
  sheet: { id: number; projectId: number },
  revs: Pick<DrawingRevision, "id" | "sheetId" | "number" | "state">[],
  step: "signoff" | "issue"
): string {
  if (sheet.id !== item.sheetId || sheet.projectId !== item.projectId)
    return "Sheet is no longer on this job — reload; nothing changed";
  const r = revs.find(
    r => r.id === item.revisionId && r.sheetId === item.sheetId
  );
  if (!r)
    return "The revision you reviewed is no longer on this sheet — reload; nothing changed";
  if (r.state !== (step === "signoff" ? "draft" : "checked"))
    return "The revision you reviewed changed state — reload; nothing changed";
  if (
    pendingRev(revs)?.id !== r.id ||
    revs.some(
      v =>
        v.number > r.number ||
        (v.id !== r.id && (v.state === "draft" || v.state === "checked"))
    )
  )
    return "The pending revision has changed — reload and review it; nothing changed";
  return "";
}

export async function putFile(projectId: number, file: z.infer<typeof zFile>) {
  const buf = Buffer.from(file.base64, "base64");
  if (!buf.length) bad("The file is empty");
  if (buf.length > MAX_FILE_BYTES) bad("File is larger than 25 MB");
  const safe = file.fileName.replace(/[^\w.-]+/g, "_");
  const mimeType = drawingFileMime(buf);
  const put = await storagePut(
    `drawings/${projectId}/${Date.now()}_${safe}`,
    buf,
    mimeType
  );
  return {
    fileKey: put.key,
    url: put.url,
    fileName: file.fileName,
    size: buf.length,
    mimeType,
  };
}

export async function putPreview(
  projectId: number,
  file: z.infer<typeof zFile> | undefined,
  thumb?: z.infer<typeof zFile>
) {
  if (!file) return null;
  if (!drawingImageMime(Buffer.from(file.base64, "base64")))
    bad("The page preview must be a JPEG, PNG or WebP image");
  const f = await putFile(projectId, file);
  const t = thumb ? await putThumb(projectId, thumb) : null;
  return {
    previewKey: f.fileKey,
    previewUrl: f.url,
    ...(t ? { thumbKey: t } : {}),
  };
}

/** Largest thumbnail accepted: a 480 px JPEG is 20 to 60 KB. */
export const THUMB_MAX_BYTES = 300_000;

/** Store a sheet thumbnail; returns its storage key. */
export async function putThumb(projectId: number, file: z.infer<typeof zFile>) {
  const buf = Buffer.from(file.base64, "base64");
  if (buf.length > THUMB_MAX_BYTES) bad("The thumbnail is too large");
  if (!drawingImageMime(buf))
    bad("The thumbnail must be a JPEG, PNG or WebP image");
  return (await putFile(projectId, file)).fileKey;
}

/** The revision fields an import or new revision carries (validated: a revision date can't be in the future). */
export function revMeta(
  input: {
    revDescription?: string | null;
    revDate?: string | null;
    source?: string | null;
    readVia?: string;
  },
  today: string
) {
  if (input.revDate && input.revDate > today)
    bad("The revision date cannot be in the future");
  return {
    description: input.revDescription?.trim() || null,
    revDate: input.revDate ?? null,
    source: input.source?.trim() || null,
    readVia: input.readVia ?? null,
  };
}

export async function sheetOr404(id: number) {
  const d = await db();
  const [x] = await d
    .select()
    .from(drawingSheets)
    .where(eq(drawingSheets.id, id))
    .limit(1);
  if (!x) notFound("Sheet");
  return x;
}

export async function setOr404(id: number) {
  const d = await db();
  const [t] = await d
    .select()
    .from(drawingSets)
    .where(eq(drawingSets.id, id))
    .limit(1);
  if (!t) notFound("Drawing set");
  return t;
}

/** Every Drawings write takes this lock FIRST, including membership changes and RFI deletion in wf.remove.
 * This serializes the sheet/revision snapshot, issue evidence and deletion checks on each owning job.
 * All reads that govern a write then use locking (current) reads, not an earlier repeatable-read snapshot.
 */
export async function lockProject(tx: Tx, projectId: number) {
  const [p] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
    .for("update");
  if (!p) notFound("Job");
}

export async function lockSet(tx: Tx, id: number, projectId: number) {
  const [t] = await tx
    .select()
    .from(drawingSets)
    .where(eq(drawingSets.id, id))
    .limit(1)
    .for("update");
  if (!t || t.projectId !== projectId) notFound("Drawing set on this job");
  return t;
}

/** Call only after lockProject; revalidate the authorized ownership and read current revisions. */
export async function lockSheet(tx: Tx, id: number, projectId: number) {
  const [x] = await tx
    .select()
    .from(drawingSheets)
    .where(eq(drawingSheets.id, id))
    .limit(1)
    .for("update");
  if (!x || x.projectId !== projectId) notFound("Sheet on this job");
  const revs = await tx
    .select()
    .from(drawingRevisions)
    .where(eq(drawingRevisions.sheetId, id))
    .orderBy(asc(drawingRevisions.number))
    .for("update");
  return { x, revs };
}

export const revLike = (revs: DrawingRevision[]) =>
  revs.map(r => ({
    number: r.number,
    state: r.state,
    hasFile: !!r.url,
    url: r.fileKey ? revFileUrl(r.id, "pdf") : sharedHosting() ? null : r.url,
    issuedAt: r.issuedAt,
  }));
/** A revision as the client sees it: its drawing and page image served from this app (see server/drawingFiles.ts). */
export const revOut = (r: DrawingRevision) => ({
  ...r,
  url: r.fileKey ? revFileUrl(r.id, "pdf") : null,
  previewUrl: r.previewKey ? revFileUrl(r.id, "preview") : null,
  thumbUrl: r.thumbKey ? revFileUrl(r.id, "thumb") : null,
});

/** Is this sheet listed on a recorded set issue? Such a sheet keeps its number for editors only. */
export async function issuedInSet(
  tx: Tx,
  x: Pick<DrawingSheet, "id" | "projectId">
) {
  const rows = await tx
    .select({ sheets: drawingSetIssues.sheets })
    .from(drawingSetIssues)
    .where(eq(drawingSetIssues.projectId, x.projectId))
    .orderBy(asc(drawingSetIssues.id))
    .for("update");
  return rows.some(r => (r.sheets ?? []).some(s => s.sheetId === x.id));
}

/** The RFI log item that holds a sheet: it must be an RFI on this job. Returns its label and whether it is still open. */
export async function rfiFor(tx: Tx, projectId: number, itemId: number) {
  const [row] = await tx
    .select({ item: wfItems, app: wfApps })
    .from(wfItems)
    .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
    .where(eq(wfItems.id, itemId))
    .limit(1)
    .for("update");
  if (!row || row.item.projectId !== projectId || row.app.key !== "rfi")
    return null;
  return {
    id: row.item.id,
    label: itemLabel(row.app, row.item),
    title: row.item.title,
    open: row.item.closedAt == null,
  };
}

export async function validateSequence(
  tx: Tx,
  projectId: number,
  taskId: number | null | undefined
) {
  if (taskId == null) return;
  const [t] = await tx
    .select({ projectId: tasks.projectId, kind: tasks.kind })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1)
    .for("update");
  if (!t || t.projectId !== projectId)
    bad("Pick an erection sequence on this job");
  if (t.kind !== "sequence")
    bad("Sheets link to erection sequences, not tasks or milestones");
}

export async function validateSet(
  tx: Tx,
  projectId: number,
  setId: number | null | undefined
) {
  if (setId == null) return;
  await lockSet(tx, setId, projectId);
}

export function log(
  ctx: Ctx,
  x: { projectId: number; id: number },
  kind: "drawingSheet" | "drawingSet",
  action: string,
  summary: string
) {
  return logActivity(ctx, {
    projectId: x.projectId,
    entityType: kind,
    entityId: x.id,
    action,
    summary,
  });
}

/** Apply a sheet patch inside a transaction (only the keys given). */
export function sheetSet(p: SheetPatch) {
  const out: Partial<DrawingSheet> = {};
  for (const [k, v] of Object.entries(p))
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

export type ActionInput = {
  action: SheetAction;
  expectedRevisionId?: number;
  holdReason?: string | null;
  holdRfiId?: number | null;
};

/** Single and bulk status changes use the same locked rules and the same event summary. */
export async function actionOnSheet(
  tx: Tx,
  x: DrawingSheet,
  revs: DrawingRevision[],
  input: ActionInput,
  today: string
) {
  if (input.action === "approve" || input.action === "revise") {
    const why = reviewRevisionProblem(revs, input.expectedRevisionId);
    if (why) throw new TRPCError({ code: "CONFLICT", message: why });
  }
  let rfi: Awaited<ReturnType<typeof rfiFor>> = null;
  if (input.action === "hold" && input.holdRfiId != null) {
    rfi = await rfiFor(tx, x.projectId, input.holdRfiId);
    if (!rfi) bad("Pick an RFI on this job");
    if (!rfi.open) bad(`${rfi.label} is already closed`);
  }
  if (input.action === "release" && x.holdRfiId != null) {
    const held = await rfiFor(tx, x.projectId, x.holdRfiId);
    if (!held)
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "The RFI holding this drawing is missing or is not an RFI on this job — PM resolution is required before releasing the hold. Nothing changed.",
      });
    if (held.open)
      bad(`Held by ${held.label} — close the RFI to lift the hold`);
  }
  const r = applyAction(x, revLike(revs), input.action, today);
  if (!r.ok) bad(r.error);
  const patch: SheetPatch = { ...r.patch };
  if (input.action === "hold") {
    patch.holdReason = input.holdReason?.trim() || null;
    patch.holdRfiId = rfi?.id ?? null;
  }
  await tx
    .update(drawingSheets)
    .set(sheetSet(patch))
    .where(eq(drawingSheets.id, x.id));
  const why =
    input.action === "hold"
      ? (rfi ? ` by ${rfi.label}` : "") +
        (input.holdReason?.trim() ? ` · ${input.holdReason.trim()}` : "")
      : "";
  return {
    x,
    status: patch.status ?? x.status,
    summary: `${x.sheetNumber} ${r.summary}${why}`,
  };
}

export async function deleteSheetRecords(tx: Tx, x: DrawingSheet) {
  // Match removeSheet's cleanup. Durable objects have no physical-delete API; deleting their records revokes access.
  await tx.delete(drawingRevisions).where(eq(drawingRevisions.sheetId, x.id));
  await tx.delete(drawingMarks).where(eq(drawingMarks.sheetId, x.id));
  await tx.delete(drawingScales).where(eq(drawingScales.sheetId, x.id));
  await tx.delete(modelReads).where(eq(modelReads.sheetId, x.id));
  await tx.delete(drawingSheets).where(eq(drawingSheets.id, x.id));
}

/** Authorize and validate the entire batch before writing any sheet, with the project lock always first. */
export async function lockBatch(tx: Tx, projectId: number, ids: number[]) {
  await lockProject(tx, projectId);
  const sheets: Awaited<ReturnType<typeof lockSheet>>[] = [];
  for (const id of [...ids].sort((a, b) => a - b))
    sheets.push(await lockSheet(tx, id, projectId));
  return sheets;
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export const sheetFields = z.object({
  setId: zId.nullable().optional(),
  sheetNumber: zText(64).min(1, "Enter a sheet number"),
  title: zText(255).min(1, "Enter a title"),
  description: z.string().max(5000).nullable().optional(),
  sequenceTaskId: zId.nullable().optional(),
  ballInCourt: zBic.optional(),
  sentDate: zDayOpt,
  returnedDate: zDayOpt,
});

export const zBatchIds = z
  .array(zId)
  .min(1)
  .max(500)
  .refine(
    ids => new Set(ids).size === ids.length,
    "Select each sheet only once"
  );
export const zBulkPatch = sheetFields
  .pick({
    setId: true,
    sequenceTaskId: true,
    ballInCourt: true,
    sentDate: true,
    returnedDate: true,
  })
  .strict()
  .refine(
    p => Object.values(p).some(v => v !== undefined),
    "Choose at least one field to change"
  );
export const zSheetAction = z.enum(
  Object.keys(SHEET_ACTIONS) as [SheetAction, ...SheetAction[]]
);

/** Signing off, taking back a sign-off and issuing need drawing.release; discarding a draft stays with upload. */
const RELEASE_REV_STEPS: ReadonlySet<string> = new Set([
  "signoff",
  "undo",
  "issue",
]);

export function sheetActionPrivilege(action: SheetAction) {
  return isReleaseAction(action)
    ? ("drawing.release" as const)
    : ("document.upload" as const);
}

export function revStepPrivilege(step: string) {
  return RELEASE_REV_STEPS.has(step)
    ? ("drawing.release" as const)
    : ("document.upload" as const);
}

/* ------------------------------------------------------------------ */
/* Revision steps (shared by single and bulk)                          */
/* ------------------------------------------------------------------ */

export async function revStep(
  ctx: Ctx,
  revisionId: number,
  step: "signoff" | "undo" | "discard" | "issue",
  expected?: { sheetId: number; projectId: number }
) {
  const d = await db();
  const [r0] = expected
    ? []
    : await d
        .select()
        .from(drawingRevisions)
        .where(eq(drawingRevisions.id, revisionId))
        .limit(1);
  if (!expected && !r0) notFound("Revision");
  const sheetId = expected?.sheetId ?? r0!.sheetId;
  const pre = await sheetOr404(sheetId);
  const projectId = expected?.projectId ?? pre.projectId;
  await requireJobModule(ctx, projectId, revStepPrivilege(step));
  const today = await orgToday();
  const out = await d.transaction(async tx => {
    await lockProject(tx, projectId);
    const { x, revs } = await lockSheet(tx, sheetId, projectId);
    if (expected && (step === "signoff" || step === "issue")) {
      const problem = bulkRevisionProblem(
        { ...expected, revisionId },
        x,
        revs,
        step
      );
      if (problem) bad(problem);
    }
    const r = revs.find(v => v.id === revisionId);
    if (!r)
      bad(`The revision is no longer on ${x.sheetNumber} — nothing changed`);
    const was = (s: string) => (s === "checked" ? "signed off" : s);
    switch (step) {
      case "signoff":
        if (r.state !== "draft")
          bad(
            `Rev ${r.number} is ${was(r.state)}, not a draft — nothing changed`
          );
        await tx
          .update(drawingRevisions)
          .set({
            state: "checked",
            checkedBy: ctx.user.id,
            checkedAt: new Date(),
          })
          .where(eq(drawingRevisions.id, r.id));
        return {
          x,
          summary: `signed off ${x.sheetNumber} Rev ${r.number}`,
          note: "",
        };
      case "undo":
        if (r.state !== "checked")
          bad(
            `Rev ${r.number} was ${was(r.state)} meanwhile — nothing changed`
          );
        await tx
          .update(drawingRevisions)
          .set({ state: "draft", checkedBy: null, checkedAt: null })
          .where(eq(drawingRevisions.id, r.id));
        return {
          x,
          summary: `withdrew sign-off on ${x.sheetNumber} Rev ${r.number}`,
          note: "",
        };
      case "discard":
        if (r.state !== "draft")
          bad(
            `Rev ${r.number} was ${was(r.state)} meanwhile — nothing discarded`
          );
        if (!issuedRev(revs))
          bad(
            `Rev ${r.number} is the only revision of ${x.sheetNumber} — delete the sheet instead`
          );
        await tx
          .delete(drawingMarks)
          .where(
            and(eq(drawingMarks.sheetId, x.id), eq(drawingMarks.rev, r.number))
          );
        await tx
          .delete(drawingScales)
          .where(
            and(
              eq(drawingScales.sheetId, x.id),
              eq(drawingScales.rev, r.number)
            )
          );
        await tx
          .delete(modelReads)
          .where(
            and(eq(modelReads.sheetId, x.id), eq(modelReads.rev, r.number))
          );
        await tx.delete(drawingRevisions).where(eq(drawingRevisions.id, r.id));
        return {
          x,
          summary: `discarded draft Rev ${r.number} of ${x.sheetNumber}`,
          note: "",
        };
      case "issue": {
        if (r.state !== "checked")
          bad(
            r.state === "draft"
              ? `Sign off Rev ${r.number} before issuing it`
              : `Rev ${r.number} was ${was(r.state)} meanwhile — nothing changed`
          );
        const prev = issuedRev(revs);
        if (prev && prev.number > r.number)
          bad(
            `Rev ${prev.number} is already issued — Rev ${r.number} would be older than it`
          );
        if (prev)
          await tx
            .update(drawingRevisions)
            .set({ state: "superseded" })
            .where(eq(drawingRevisions.id, prev.id));
        await tx
          .update(drawingRevisions)
          .set({ state: "issued", issuedBy: ctx.user.id, issuedAt: today })
          .where(eq(drawingRevisions.id, r.id));
        const eff = issueEffect(x, today);
        await tx
          .update(drawingSheets)
          .set({ ...sheetSet(eff.patch), currentRev: r.number })
          .where(eq(drawingSheets.id, x.id));
        return {
          x,
          summary: `issued ${x.sheetNumber} Rev ${r.number}${prev ? ` (supersedes Rev ${prev.number})` : ""}${eff.note}`,
          note: eff.note,
        };
      }
    }
  });
  await log(ctx, out.x, "drawingSheet", step, out.summary);
  return { ok: true, summary: out.summary };
}
