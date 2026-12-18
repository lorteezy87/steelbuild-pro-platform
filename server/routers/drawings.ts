/**
 * Drawing register: sets, sheets, revisions (draft → signed off → issued → superseded), holds and set issues.
 * Rules are in shared/drawings.ts and are enforced here against the database as it is now — the client only uses
 * them to show the actions that will succeed.
 *
 * Privileges: viewing needs project.view; sheets, revisions and holds need document.upload; drawing sets and
 * recording set issues need project.edit (editors), as does renumbering or deleting a sheet a set issue sent.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  SET_KINDS,
  SHEET_ACTIONS,
  issueSnapshot,
  normSheet,
  sheetNumberProblem,
  sheetEditProblem,
  type SheetAction,
} from "@shared/drawings";
import {
  activities,
  drawingRevisions,
  drawingSetIssues,
  drawingSets,
  drawingSheets,
  tasks,
  users,
  wfApps,
  wfItems,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { hasPriv, requireJobModule } from "../security/guard";
import { orgToday } from "../services/calendars";
import { logActivity } from "../services/events";
import { itemLabel } from "../services/wf";
import { bad, zDay, zId, zText } from "./_util";
import {
  zFile,
  zPurpose,
  zRevMeta,
  isDup,
  putFile,
  putPreview,
  revMeta,
  sheetOr404,
  setOr404,
  lockProject,
  lockSet,
  lockSheet,
  revLike,
  revOut,
  issuedInSet,
  validateSequence,
  validateSet,
  log,
  actionOnSheet,
  deleteSheetRecords,
  sheetFields,
  sheetActionPrivilege,
} from "./drawingProcedures/shared";
import { bulkProcedures } from "./drawingProcedures/bulk";
import { revisionsProcedures } from "./drawingProcedures/revisions";
import { titleBlockProcedures } from "./drawingProcedures/titleBlock";
import { markupProcedures } from "./drawingProcedures/markup";

export const drawingsRouter = router({
  /** Everything the Drawings tab shows for one job. */
  register: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      const [
        sets,
        sheets,
        issues,
        sequences,
        today,
        canEdit,
        canUpload,
        canRelease,
      ] = await Promise.all([
        d
          .select()
          .from(drawingSets)
          .where(eq(drawingSets.projectId, input.projectId))
          .orderBy(asc(drawingSets.number)),
        d
          .select()
          .from(drawingSheets)
          .where(eq(drawingSheets.projectId, input.projectId))
          .orderBy(asc(drawingSheets.sheetNumber)),
        d
          .select()
          .from(drawingSetIssues)
          .where(eq(drawingSetIssues.projectId, input.projectId))
          .orderBy(desc(drawingSetIssues.number)),
        d
          .select({
            id: tasks.id,
            name: tasks.name,
            wbs: tasks.wbs,
            startDate: tasks.startDate,
            sortOrder: tasks.sortOrder,
          })
          .from(tasks)
          .where(
            and(
              eq(tasks.projectId, input.projectId),
              eq(tasks.kind, "sequence")
            )
          )
          .orderBy(asc(tasks.sortOrder), asc(tasks.id)),
        orgToday(),
        hasPriv(ctx, "project.edit", input.projectId),
        hasPriv(ctx, "document.upload", input.projectId),
        hasPriv(ctx, "drawing.release", input.projectId),
      ]);
      const sheetIds = sheets.map(x => x.id);
      const revs = sheetIds.length
        ? await d
            .select()
            .from(drawingRevisions)
            .where(inArray(drawingRevisions.sheetId, sheetIds))
            .orderBy(desc(drawingRevisions.number))
        : [];
      const rfiIds = Array.from(
        new Set(
          sheets.map(x => x.holdRfiId).filter((v): v is number => v != null)
        )
      );
      const [rfiRows, openRfis] = await Promise.all([
        rfiIds.length
          ? d
              .select({ item: wfItems, app: wfApps })
              .from(wfItems)
              .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
              .where(inArray(wfItems.id, rfiIds))
          : Promise.resolve([]),
        d
          .select({ item: wfItems, app: wfApps })
          .from(wfItems)
          .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
          .where(
            and(
              eq(wfItems.projectId, input.projectId),
              eq(wfApps.key, "rfi"),
              isNull(wfItems.closedAt)
            )
          )
          .orderBy(desc(wfItems.number)),
      ]);
      const rfiById = new Map(
        rfiRows
          .filter(
            r => r.item.projectId === input.projectId && r.app.key === "rfi"
          )
          .map(r => [
            r.item.id,
            {
              id: r.item.id,
              label: itemLabel(r.app, r.item),
              title: r.item.title,
              open: r.item.closedAt == null,
            },
          ])
      );
      const issuedSheetIds = new Set(
        issues.flatMap(q => (q.sheets ?? []).map(s => s.sheetId))
      );
      return {
        today,
        canEdit,
        canUpload,
        canRelease,
        sets,
        issues,
        sequences,
        openRfis: openRfis.map(r => ({
          id: r.item.id,
          label: itemLabel(r.app, r.item),
          title: r.item.title,
        })),
        sheets: sheets.map(x => ({
          ...x,
          revs: revs.filter(r => r.sheetId === x.id).map(revOut),
          holdRfi: x.holdRfiId ? (rfiById.get(x.holdRfiId) ?? null) : null,
          inSetIssue: issuedSheetIds.has(x.id),
        })),
      };
    }),

  /** Change history of one sheet or set. */
  history: protectedProcedure
    .input(z.object({ kind: z.enum(["drawingSheet", "drawingSet"]), id: zId }))
    .query(async ({ ctx, input }) => {
      const rec =
        input.kind === "drawingSheet"
          ? await sheetOr404(input.id)
          : await setOr404(input.id);
      await requireJobModule(ctx, rec.projectId);
      const d = await db();
      return d
        .select({
          id: activities.id,
          action: activities.action,
          summary: activities.summary,
          createdAt: activities.createdAt,
          userName: users.name,
        })
        .from(activities)
        .leftJoin(users, eq(users.id, activities.userId))
        .where(
          and(
            eq(activities.entityType, input.kind),
            eq(activities.entityId, input.id)
          )
        )
        .orderBy(desc(activities.createdAt), desc(activities.id))
        .limit(100);
    }),

  /* ---------------------------- Sets ---------------------------- */

  saveSet: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        id: zId.optional(),
        number: zText(32).min(1, "Enter a set number"),
        name: zText(255).min(1, "Enter a set name"),
        kind: z.enum(Object.keys(SET_KINDS) as [string, ...string[]]),
        description: z.string().max(5000).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.edit");
      const d = await db();
      if (input.id && (await setOr404(input.id)).projectId !== input.projectId)
        bad("Drawing set not found on this job");
      const values = {
        number: input.number.trim(),
        name: input.name.trim(),
        kind: input.kind,
        description: input.description?.trim() || null,
      };
      try {
        const id = await d.transaction(async tx => {
          await lockProject(tx, input.projectId);
          const others = await tx
            .select({ id: drawingSets.id, number: drawingSets.number })
            .from(drawingSets)
            .where(eq(drawingSets.projectId, input.projectId))
            .orderBy(asc(drawingSets.id))
            .for("update");
          if (
            others.some(
              t =>
                t.id !== input.id &&
                t.number.trim().toLowerCase() === values.number.toLowerCase()
            )
          )
            bad(`Set ${input.number} already exists on this job`);
          if (input.id) {
            const t = await lockSet(tx, input.id, input.projectId);
            await tx
              .update(drawingSets)
              .set(values)
              .where(eq(drawingSets.id, t.id));
            return t.id;
          }
          const [{ id }] = await tx
            .insert(drawingSets)
            .values({
              ...values,
              projectId: input.projectId,
              createdBy: ctx.user.id,
            })
            .$returningId();
          return id;
        });
        await log(
          ctx,
          { projectId: input.projectId, id },
          "drawingSet",
          input.id ? "update" : "create",
          input.id
            ? `edited drawing set ${values.number}`
            : `created drawing set ${values.number} ${values.name}`
        );
        return { id };
      } catch (e) {
        if (isDup(e)) bad(`Set ${input.number} already exists on this job`);
        throw e;
      }
    }),

  /** Delete a set and its recorded issues. Its sheets stay in the register, not in a set. */
  removeSet: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const t = await setOr404(input.id);
      await requireJobModule(ctx, t.projectId, "project.edit");
      const d = await db();
      let moved = 0;
      await d.transaction(async tx => {
        await lockProject(tx, t.projectId);
        await lockSet(tx, t.id, t.projectId);
        const kids = await tx
          .select({ id: drawingSheets.id })
          .from(drawingSheets)
          .where(eq(drawingSheets.setId, t.id))
          .orderBy(asc(drawingSheets.id))
          .for("update");
        moved = kids.length;
        if (kids.length)
          await tx
            .update(drawingSheets)
            .set({ setId: null })
            .where(eq(drawingSheets.setId, t.id));
        await tx
          .delete(drawingSetIssues)
          .where(eq(drawingSetIssues.setId, t.id));
        await tx.delete(drawingSets).where(eq(drawingSets.id, t.id));
      });
      await logActivity(ctx, {
        projectId: t.projectId,
        entityType: "drawingSet",
        entityId: t.id,
        action: "delete",
        summary: `deleted drawing set ${t.number}`,
      });
      return { ok: true, moved };
    }),

  /** Record a set issue: the issued revision of each sheet the purpose allows (computed here, not by the client). */
  recordIssue: protectedProcedure
    .input(
      z.object({
        setId: zId,
        purpose: zPurpose,
        issueDate: zDay,
        note: zText(1000).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const t = await setOr404(input.setId);
      await requireJobModule(ctx, t.projectId, "project.edit");
      const today = await orgToday();
      if (input.issueDate > today)
        bad("The issue date cannot be in the future");
      const d = await db();
      const result = await d.transaction(async tx => {
        await lockProject(tx, t.projectId);
        const currentSet = await lockSet(tx, t.id, t.projectId);
        const kids = await tx
          .select()
          .from(drawingSheets)
          .where(
            and(
              eq(drawingSheets.setId, currentSet.id),
              eq(drawingSheets.projectId, currentSet.projectId)
            )
          )
          .orderBy(asc(drawingSheets.id))
          .for("update");
        if (!kids.length) bad("Add sheets to this set before issuing it");
        const revs = await tx
          .select()
          .from(drawingRevisions)
          .where(
            inArray(
              drawingRevisions.sheetId,
              kids.map(x => x.id)
            )
          )
          .orderBy(asc(drawingRevisions.sheetId), asc(drawingRevisions.number))
          .for("update");
        const snap = issueSnapshot(
          [...kids]
            .sort((a, b) => a.sheetNumber.localeCompare(b.sheetNumber))
            .map(x => ({
              ...x,
              revs: revLike(revs.filter(r => r.sheetId === x.id)),
            })),
          input.purpose
        );
        if (!snap.sheets.length)
          bad(
            ["For erection", "For construction"].includes(input.purpose)
              ? "No sheet in this set is released with an issued revision"
              : "No sheet in this set has an issued revision yet"
          );
        const prior = await tx
          .select({ n: drawingSetIssues.number })
          .from(drawingSetIssues)
          .where(eq(drawingSetIssues.setId, t.id))
          .orderBy(desc(drawingSetIssues.number))
          .limit(1)
          .for("update");
        const number = (prior[0]?.n ?? 0) + 1;
        const [{ id }] = await tx
          .insert(drawingSetIssues)
          .values({
            setId: currentSet.id,
            projectId: currentSet.projectId,
            number,
            purpose: input.purpose,
            issueDate: input.issueDate,
            note: input.note?.trim() || null,
            sheets: snap.sheets,
            skipped: snap.skipped,
            issuedBy: ctx.user.id,
          })
          .$returningId();
        return {
          id,
          number,
          recorded: snap.sheets.length,
          skipped: snap.skipped,
          currentSet,
        };
      });
      await log(
        ctx,
        result.currentSet,
        "drawingSet",
        "issue",
        `recorded issue ${result.number} of ${result.currentSet.number} ${input.purpose.toLowerCase()} — ${result.recorded} sheet${result.recorded === 1 ? "" : "s"}${result.skipped.length ? `, ${result.skipped.length} left out` : ""}`
      );
      const { currentSet: _set, ...out } = result;
      return out;
    }),

  /* --------------------------- Sheets --------------------------- */

  /** Add a sheet (with its starting revision as a draft, optionally with its drawing) or edit its details. */
  saveSheet: protectedProcedure
    .input(
      sheetFields.extend({
        projectId: zId,
        id: zId.optional(),
        startRev: z.number().int().min(0).max(999).optional(),
        file: zFile.optional(),
        ...zRevMeta,
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "document.upload");
      const d = await db();
      if (input.id) {
        const pre = await sheetOr404(input.id);
        if (pre.projectId !== input.projectId)
          bad("Sheet not found on this job");
        if (input.file || input.preview || input.startRev != null)
          bad("Attach drawings to a revision instead");
      }
      if (
        input.sentDate &&
        input.returnedDate &&
        input.returnedDate < input.sentDate
      )
        bad("The returned date cannot be before the sent date");
      const today = await orgToday();
      if (
        (input.sentDate && input.sentDate > today) ||
        (input.returnedDate && input.returnedDate > today)
      )
        bad("Sent and returned dates cannot be in the future");
      const sheetNumber = input.sheetNumber.trim();
      const base = {
        setId: input.setId ?? null,
        sheetNumber,
        sheetKey: normSheet(sheetNumber),
        title: input.title.trim(),
        description: input.description?.trim() || null,
        sequenceTaskId: input.sequenceTaskId ?? null,
      };
      try {
        if (!input.id && (input.sentDate || input.returnedDate))
          bad(
            "A new sheet is in detailing — submit it for review once a revision is issued"
          );
        const startRev = input.startRev ?? 0;
        const meta = revMeta(input, today);
        // Upload before opening the transaction (a failed upload leaves no half-made sheet),
        // then revalidate all membership/ownership under the job lock.
        const f =
          !input.id && input.file
            ? await putFile(input.projectId, input.file)
            : null;
        const pv = !input.id
          ? await putPreview(input.projectId, input.preview, input.thumb)
          : null;
        const result = await d.transaction(async tx => {
          await lockProject(tx, input.projectId);
          await validateSet(tx, input.projectId, input.setId);
          await validateSequence(tx, input.projectId, input.sequenceTaskId);
          const existing = await tx
            .select({
              id: drawingSheets.id,
              sheetNumber: drawingSheets.sheetNumber,
            })
            .from(drawingSheets)
            .where(eq(drawingSheets.projectId, input.projectId))
            .orderBy(asc(drawingSheets.id))
            .for("update");
          const problem = sheetNumberProblem(
            existing,
            sheetNumber,
            input.id ?? null
          );
          if (problem) bad(problem);
          if (input.id) {
            const { x } = await lockSheet(tx, input.id, input.projectId);
            if (
              x.sheetNumber !== sheetNumber &&
              (await issuedInSet(tx, x)) &&
              !(await hasPriv(ctx, "project.edit", x.projectId))
            )
              bad(
                "This sheet was sent on a set issue, so only an editor can renumber it"
              );
            const sentDate =
              input.sentDate === undefined ? x.sentDate : input.sentDate;
            const returnedDate =
              input.returnedDate === undefined
                ? x.returnedDate
                : input.returnedDate;
            // Status changes only through the actions; dates must remain consistent with the locked current status.
            const dateProblem = sheetEditProblem(x, input, today);
            if (dateProblem) bad(dateProblem);
            await tx
              .update(drawingSheets)
              .set({
                ...base,
                ballInCourt: input.ballInCourt ?? x.ballInCourt,
                sentDate,
                returnedDate,
              })
              .where(eq(drawingSheets.id, x.id));
            return {
              id: x.id,
              summary:
                x.sheetNumber !== sheetNumber
                  ? `renumbered sheet ${x.sheetNumber} to ${sheetNumber}`
                  : `edited sheet ${sheetNumber}`,
            };
          }
          const [{ id }] = await tx
            .insert(drawingSheets)
            .values({
              ...base,
              projectId: input.projectId,
              status: "DET",
              ballInCourt: input.ballInCourt ?? "Detailer",
              createdBy: ctx.user.id,
            })
            .$returningId();
          await tx.insert(drawingRevisions).values({
            sheetId: id,
            number: startRev,
            state: "draft",
            createdBy: ctx.user.id,
            ...meta,
            ...(f ?? {}),
            ...(pv ?? {}),
          });
          return {
            id,
            summary: `added sheet ${sheetNumber} ${base.title} · Rev ${startRev} draft${meta.source ? ` · ${meta.source}` : ""}`,
          };
        });
        await log(
          ctx,
          { projectId: input.projectId, id: result.id },
          "drawingSheet",
          input.id ? "update" : "create",
          result.summary
        );
        return { id: result.id };
      } catch (e) {
        if (isDup(e)) bad(`Sheet ${sheetNumber} already exists on this job`);
        throw e;
      }
    }),

  /** Delete a sheet with its revisions. One sent on a set issue: editors only (the issue keeps its number). */
  removeSheet: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const pre = await sheetOr404(input.id);
      await requireJobModule(ctx, pre.projectId, "drawing.release");
      const d = await db();
      const x = await d.transaction(async tx => {
        await lockProject(tx, pre.projectId);
        const { x } = await lockSheet(tx, input.id, pre.projectId);
        if (
          (await issuedInSet(tx, x)) &&
          !(await hasPriv(ctx, "project.edit", x.projectId))
        )
          bad(
            `${x.sheetNumber} has been sent on a set issue, so only an editor can delete it`
          );
        await deleteSheetRecords(tx, x);
        return x;
      });
      await log(
        ctx,
        x,
        "drawingSheet",
        "delete",
        `deleted sheet ${x.sheetNumber}`
      );
      return { ok: true };
    }),

  /** Submit, approve, revise & resubmit, place on hold or release a hold. */
  action: protectedProcedure
    .input(
      z.object({
        id: zId,
        action: z.enum(
          Object.keys(SHEET_ACTIONS) as [SheetAction, ...SheetAction[]]
        ),
        expectedRevisionId: zId.optional(),
        holdReason: zText(500).nullable().optional(),
        holdRfiId: zId.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const pre = await sheetOr404(input.id);
      await requireJobModule(
        ctx,
        pre.projectId,
        sheetActionPrivilege(input.action)
      );
      const today = await orgToday();
      const d = await db();
      const res = await d.transaction(async tx => {
        await lockProject(tx, pre.projectId);
        const { x, revs } = await lockSheet(tx, input.id, pre.projectId);
        return actionOnSheet(tx, x, revs, input, today);
      });
      await log(ctx, res.x, "drawingSheet", input.action, res.summary);
      return { status: res.status };
    }),
  ...bulkProcedures,
  ...revisionsProcedures,
  ...titleBlockProcedures,
  ...markupProcedures,
});

// Kept importable from here for existing callers.
export {
  TB_DEFAULT,
  drawingImageMime,
  drawingFileMime,
  bulkRevisionProblem,
} from "./drawingProcedures/shared";
