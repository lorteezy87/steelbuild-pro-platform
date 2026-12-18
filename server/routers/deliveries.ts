import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { DELIVERY_STATUSES } from "@shared/domain";
import { deliveryRisk } from "@shared/delivery";
import {
  receiptSummary,
  receivedStatus,
  shortFromCount,
} from "@shared/receiving";
import { decodeReportPhoto } from "../services/dailyReportPhotos";
import { storagePut } from "../storage";
import {
  companies,
  deliveries,
  documents,
  documentVersions,
  projectCompanies,
  tasks,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { getSetting } from "../bootstrap";
import { db } from "../db";
import { hasPriv, requireJobModule } from "../security/guard";
import { getCalendar, orgToday } from "../services/calendars";
import { emit, logActivity } from "../services/events";
import { recomputeProject } from "../services/recompute";
import { createItem, getApp } from "../services/wf";
import {
  bad,
  defined,
  getProjectOr404,
  getTaskOr404,
  zDay,
  zDayOpt,
  zId,
  zText,
} from "./_util";

const enumOf = <T extends Record<string, string>>(o: T) =>
  z.enum(Object.keys(o) as [string, ...string[]]);

const fields = z.object({
  projectId: zId,
  sequenceTaskId: zId.nullable().optional(),
  loadNumber: zText(32).min(1),
  description: zText(500).nullable().optional(),
  fabricatorCompanyId: zId.nullable().optional(),
  needDate: zDayOpt,
  promisedDate: zDayOpt,
  shippedDate: zDayOpt,
  receivedDate: zDayOpt,
  tons: z.number().min(0).optional(),
  pieces: z.number().int().min(0).optional(),
  ticketNumber: zText(64).nullable().optional(),
  status: enumOf(DELIVERY_STATUSES).optional(),
  shortageNotes: z.string().max(5000).nullable().optional(),
});

async function defaultNeedDate(
  projectId: number,
  sequenceTaskId: number | null | undefined
) {
  if (!sequenceTaskId) return null;
  const t = await getTaskOr404(sequenceTaskId);
  if (!t.startDate) return null;
  const p = await getProjectOr404(projectId);
  const cal = await getCalendar(p.calendarId);
  const org = await getSetting<{ deliveryLeadDays?: number }>("org", {});
  return cal.addWorkDays(t.startDate, -(org.deliveryLeadDays ?? 2));
}

export const deliveriesRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      const d = await db();
      const today = await orgToday();
      const rows = await d
        .select()
        .from(deliveries)
        .where(eq(deliveries.projectId, input.projectId))
        .orderBy(asc(deliveries.needDate), asc(deliveries.loadNumber));
      const seqIds = Array.from(
        new Set(rows.map(r => r.sequenceTaskId).filter((x): x is number => !!x))
      );
      const seqs = seqIds.length
        ? await d
            .select({
              id: tasks.id,
              name: tasks.name,
              startDate: tasks.startDate,
              location: tasks.location,
            })
            .from(tasks)
            .where(inArray(tasks.id, seqIds))
        : [];
      const coIds = Array.from(
        new Set(
          rows.map(r => r.fabricatorCompanyId).filter((x): x is number => !!x)
        )
      );
      const cos = coIds.length
        ? await d
            .select({ id: companies.id, name: companies.name })
            .from(companies)
            .where(inArray(companies.id, coIds))
        : [];
      return rows.map(r => ({
        ...r,
        sequence: seqs.find(s => s.id === r.sequenceTaskId) ?? null,
        fabricatorName:
          cos.find(c => c.id === r.fabricatorCompanyId)?.name ?? null,
        risk: deliveryRisk(r, today),
      }));
    }),

  upsert: protectedProcedure
    .input(fields.extend({ id: zId.optional() }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "delivery.edit");
      const d = await db();
      const { id, ...rest } = input;
      if (rest.sequenceTaskId) {
        const t = await getTaskOr404(rest.sequenceTaskId);
        if (t.projectId !== input.projectId)
          bad("Sequence belongs to a different job");
      }
      if (
        rest.receivedDate &&
        (!rest.status ||
          rest.status === "scheduled" ||
          rest.status === "shipped")
      )
        rest.status = "received";
      else if (
        rest.shippedDate &&
        (!rest.status || rest.status === "scheduled")
      )
        rest.status = "shipped";
      if (id) {
        const [before] = await d
          .select()
          .from(deliveries)
          .where(eq(deliveries.id, id))
          .limit(1);
        if (!before || before.projectId !== input.projectId)
          bad("Load not found");
        await d
          .update(deliveries)
          .set(defined(rest))
          .where(eq(deliveries.id, id));
        if (rest.status && rest.status !== before.status) {
          await logActivity(ctx, {
            projectId: input.projectId,
            entityType: "delivery",
            entityId: id,
            action: "status",
            summary: `load ${before.loadNumber} → ${DELIVERY_STATUSES[rest.status as keyof typeof DELIVERY_STATUSES]}`,
          });
        }
        await emit(ctx, "delivery", "update", {
          id,
          projectId: input.projectId,
          status: rest.status ?? before.status,
        });
        await recomputeProject(input.projectId);
        return { id };
      }
      if (!rest.needDate)
        rest.needDate = await defaultNeedDate(
          input.projectId,
          rest.sequenceTaskId
        );
      if (!rest.fabricatorCompanyId) {
        const [fab] = await d
          .select()
          .from(projectCompanies)
          .where(
            and(
              eq(projectCompanies.projectId, input.projectId),
              eq(projectCompanies.role, "fabricator")
            )
          )
          .limit(1);
        rest.fabricatorCompanyId = fab?.companyId ?? null;
      }
      const [{ id: newId }] = await d
        .insert(deliveries)
        .values({ ...rest, createdBy: ctx.user.id })
        .$returningId();
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "delivery",
        entityId: newId,
        action: "create",
        summary: `scheduled load ${rest.loadNumber}`,
      });
      await emit(ctx, "delivery", "add", {
        id: newId,
        projectId: input.projectId,
        loadNumber: rest.loadNumber,
      });
      await recomputeProject(input.projectId);
      return { id: newId };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [row] = await d
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, input.id))
        .limit(1);
      if (!row) return { ok: true };
      await requireJobModule(ctx, row.projectId, "delivery.edit");
      await d.delete(deliveries).where(eq(deliveries.id, input.id));
      await emit(ctx, "delivery", "delete", {
        id: row.id,
        projectId: row.projectId,
      });
      await recomputeProject(row.projectId);
      return { ok: true };
    }),

  /** One-click Delay Notice from a late / at-risk load, pre-filled with Fabricator as responsible party. */
  createDelayNotice: protectedProcedure
    .input(z.object({ deliveryId: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [row] = await d
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, input.deliveryId))
        .limit(1);
      if (!row) bad("Load not found");
      await requireJobModule(ctx, row.projectId, "log.create");
      const app = await getApp("delay");
      const today = await orgToday();
      const seq = row.sequenceTaskId
        ? await getTaskOr404(row.sequenceTaskId)
        : null;
      const [fab] = row.fabricatorCompanyId
        ? await d
            .select({ name: companies.name })
            .from(companies)
            .where(eq(companies.id, row.fabricatorCompanyId))
            .limit(1)
        : [];
      const p = await getProjectOr404(row.projectId);
      const late = row.receivedDate ?? row.promisedDate;
      const res = await createItem(ctx, {
        appId: app.id,
        projectId: row.projectId,
        title: `Late delivery — Load ${row.loadNumber}${seq ? ` (${seq.name})` : ""}`,
        description:
          `Load ${row.loadNumber}${fab?.name ? ` from ${fab.name}` : ""} was needed on site ${row.needDate ?? "(no need date)"}` +
          `${late ? `; ${row.receivedDate ? "received" : "promised"} ${late}` : ""}.` +
          `${row.shortageNotes ? `\nNotes: ${row.shortageNotes}` : ""}`,
        priority: "high",
        responsibleParty: "fabricator",
        linkedDeliveryId: row.id,
        linkedTaskId: seq?.id ?? null,
        customFields: {
          event_date: today,
          cause: "late_delivery",
          location: seq?.location ?? null,
          affected_sequences: seq?.name ?? null,
          references: row.ticketNumber
            ? `Delivery ticket ${row.ticketNumber}`
            : null,
        },
        canFinancial: await hasPriv(ctx, "project.financials", p.id),
      });
      return res;
    }),

  /**
   * Receive a load at the gate: count the pieces, record shorts and damage, attach the ticket photo,
   * and (when something is wrong) open a Delivery Issue for the fabricator in the same step.
   */
  receive: protectedProcedure
    .input(
      z.object({
        id: zId,
        projectId: zId,
        receivedDate: zDay,
        piecesCounted: z.number().int().min(0).max(100000),
        piecesShort: z.number().int().min(0).max(100000).optional(),
        piecesDamaged: z.number().int().min(0).max(100000),
        ticketNumber: zText(64).nullable().optional(),
        notes: z.string().max(5000).nullable().optional(),
        pieceMarks: zText(500).nullable().optional(),
        ticketPhoto: z
          .object({
            fileName: z.string().trim().min(1).max(255),
            mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
            base64: z
              .string()
              .min(1)
              .max(Math.ceil((8 * 1024 * 1024) / 3) * 4),
            sha256: z
              .string()
              .regex(/^[a-fA-F0-9]{64}$/)
              .transform(v => v.toLowerCase()),
          })
          .optional(),
        openIssue: z.boolean().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "delivery.edit");
      const d = await db();
      const [row] = await d
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, input.id))
        .limit(1);
      if (!row || row.projectId !== input.projectId) bad("Load not found");
      if (!["scheduled", "shipped"].includes(row.status))
        bad(
          `Load ${row.loadNumber} is already ${row.status.replace("_", " ")}. Undo that receipt first.`
        );
      const bytes = input.ticketPhoto
        ? decodeReportPhoto(input.ticketPhoto)
        : null;
      const count = {
        piecesExpected: row.pieces,
        piecesCounted: input.piecesCounted,
        piecesShort:
          input.piecesShort ?? shortFromCount(row.pieces, input.piecesCounted),
        piecesDamaged: input.piecesDamaged,
      };
      if (count.piecesDamaged > count.piecesCounted)
        bad("Damaged pieces cannot be more than the pieces counted");
      const status = receivedStatus(count);
      const summary = receiptSummary(count);
      const notes = input.notes?.trim() || null;
      await d
        .update(deliveries)
        .set({
          status,
          receivedDate: input.receivedDate,
          piecesCounted: count.piecesCounted,
          piecesShort: count.piecesShort,
          piecesDamaged: count.piecesDamaged,
          receivedBy: ctx.user.id,
          receivedAt: new Date(),
          ...(input.ticketNumber !== undefined
            ? { ticketNumber: input.ticketNumber || null }
            : {}),
          ...(notes || status !== "received"
            ? {
                shortageNotes:
                  [status === "received" ? null : summary, notes]
                    .filter(Boolean)
                    .join(". ") || null,
              }
            : {}),
        })
        .where(eq(deliveries.id, row.id));
      let ticketDocumentId: number | null = null;
      if (bytes && input.ticketPhoto) {
        const ext =
          input.ticketPhoto.mimeType === "image/jpeg"
            ? "jpg"
            : input.ticketPhoto.mimeType === "image/png"
              ? "png"
              : "webp";
        const stored = await storagePut(
          `documents/${row.projectId}/deliveries/${row.id}/${Date.now()}-ticket.${ext}`,
          bytes,
          input.ticketPhoto.mimeType
        );
        [{ id: ticketDocumentId }] = await d
          .insert(documents)
          .values({
            projectId: row.projectId,
            entityType: "delivery",
            entityId: row.id,
            name: `Ticket · Load ${row.loadNumber}`,
            category: "delivery_tickets",
            currentRevision: "1",
            createdBy: ctx.user.id,
          })
          .$returningId();
        await d.insert(documentVersions).values({
          documentId: ticketDocumentId,
          revision: "1",
          fileKey: stored.key,
          url: stored.url,
          fileName: input.ticketPhoto.fileName,
          size: bytes.length,
          mimeType: input.ticketPhoto.mimeType,
          uploadedBy: ctx.user.id,
        });
      }
      await logActivity(ctx, {
        projectId: row.projectId,
        entityType: "delivery",
        entityId: row.id,
        action: "receive",
        summary: `received load ${row.loadNumber}: ${summary}`,
      });
      let issue: { id: number; label: string } | null = null;
      if (
        status !== "received" &&
        input.openIssue &&
        (await hasPriv(ctx, "log.create", row.projectId))
      ) {
        const app = await getApp("delivery_issue");
        const seq = row.sequenceTaskId
          ? await getTaskOr404(row.sequenceTaskId)
          : null;
        const res = await createItem(ctx, {
          appId: app.id,
          projectId: row.projectId,
          title: `Load ${row.loadNumber}: ${[
            count.piecesShort ? `${count.piecesShort} short` : null,
            count.piecesDamaged ? `${count.piecesDamaged} damaged` : null,
          ]
            .filter(Boolean)
            .join(", ")}`,
          description:
            `Received ${input.receivedDate}: ${summary}.` +
            `${row.ticketNumber || input.ticketNumber ? ` Ticket ${input.ticketNumber || row.ticketNumber}.` : ""}` +
            `${notes ? `\n${notes}` : ""}`,
          priority: "high",
          responsibleParty: "fabricator",
          linkedDeliveryId: row.id,
          linkedTaskId: seq?.id ?? null,
          customFields: {
            issue_type: count.piecesDamaged ? "damaged" : "short",
            load_number: row.loadNumber,
            pieces_affected: count.piecesShort + count.piecesDamaged,
            piece_marks: input.pieceMarks || null,
          },
          canFinancial: await hasPriv(ctx, "project.financials", row.projectId),
        });
        issue = { id: res.id, label: res.label };
      }
      await emit(ctx, "delivery", "update", {
        id: row.id,
        projectId: row.projectId,
        status,
      });
      await recomputeProject(row.projectId);
      return { status, summary, issue, ticketDocumentId };
    }),

  /**
   * Undo a receipt: the load goes back to shipped (or scheduled) and the count is cleared. The ticket
   * photo and any Delivery Issue stay, because they may already have gone to the fabricator.
   */
  undoReceive: protectedProcedure
    .input(z.object({ id: zId, projectId: zId }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "delivery.edit");
      const d = await db();
      const [row] = await d
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, input.id))
        .limit(1);
      if (!row || row.projectId !== input.projectId) bad("Load not found");
      if (!["received", "received_short", "damaged"].includes(row.status))
        bad(`Load ${row.loadNumber} has not been received`);
      const status = row.shippedDate ? "shipped" : "scheduled";
      await d
        .update(deliveries)
        .set({
          status,
          receivedDate: null,
          piecesCounted: null,
          piecesShort: null,
          piecesDamaged: null,
          receivedBy: null,
          receivedAt: null,
        })
        .where(eq(deliveries.id, row.id));
      await logActivity(ctx, {
        projectId: row.projectId,
        entityType: "delivery",
        entityId: row.id,
        action: "status",
        summary: `undid receipt of load ${row.loadNumber} → ${DELIVERY_STATUSES[status]}`,
      });
      await emit(ctx, "delivery", "update", {
        id: row.id,
        projectId: row.projectId,
        status,
      });
      await recomputeProject(row.projectId);
      return { status };
    }),
});
