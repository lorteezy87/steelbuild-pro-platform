import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { calendarSubscriptions, projects } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule, visibleProjects } from "../security/guard";
import { accessTokenFor } from "../services/connect/oauth";
import {
  MAX_DOCUMENT_BYTES,
  storeNewDocument,
} from "../services/documentStore";
import { logActivity } from "../services/events";
import {
  jobCalendarEntries,
  removeJobCalendar,
  runSubscription,
} from "../services/microsoft/calendar";
import { graphBytes, graphGet, graphId } from "../services/microsoft/graph";
import { assertFolderOnJob } from "./documentFolders";
import { explainConnect, requireProvider } from "./connect";
import { bad, zId } from "./_util";

const LABEL = "Microsoft 365";
const zGraphId = z.string().min(1).max(512);
const MAX_PICK = 20;

type DriveItem = {
  id?: string;
  name?: string;
  size?: number;
  lastModifiedDateTime?: string;
  folder?: { childCount?: number };
  file?: { mimeType?: string };
};
type Message = {
  id?: string;
  subject?: string;
  receivedDateTime?: string;
  hasAttachments?: boolean;
  bodyPreview?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
};
type Attachment = {
  "@odata.type"?: string;
  id?: string;
  name?: string;
  size?: number;
  contentType?: string;
  isInline?: boolean;
  contentBytes?: string;
};

async function token(userId: number) {
  return accessTokenFor(requireProvider("microsoft"), userId);
}
const fileName = (value: string) =>
  value
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200) || "file";
const withoutExtension = (value: string) => value.replace(/\.[^.]{1,8}$/, "");

/**
 * Microsoft 365 with the signed-in person's own account: bring a file in from OneDrive, file an
 * Outlook email on a job, and keep a job's deliveries and milestones on their Outlook calendar.
 *
 * Reading is on request only. Nothing is read from a mailbox or a drive until the person opens the
 * picker, and only what they pick is copied. Nothing is ever sent, changed or deleted in their mail
 * or files; the calendar entries this app makes live in a calendar of its own.
 */
export const microsoftRouter = router({
  /** One folder of the person's OneDrive: folders first, then files. */
  driveList: protectedProcedure
    .input(z.object({ folderId: zGraphId.nullable().default(null) }))
    .query(async ({ ctx, input }) => {
      try {
        const access = await token(ctx.user.id);
        const page = await graphGet<{ value?: DriveItem[] }>(
          access,
          input.folderId
            ? `/me/drive/items/${graphId(input.folderId)}/children`
            : "/me/drive/root/children",
          {
            $select: "id,name,size,lastModifiedDateTime,folder,file",
            $top: "200",
            $orderby: "name",
          }
        );
        const items = (page.value ?? [])
          .filter(i => i.id && i.name && (i.folder || i.file))
          .map(i => ({
            id: i.id!,
            name: i.name!,
            isFolder: !!i.folder,
            size: i.folder ? null : (i.size ?? 0),
            modifiedAt: i.lastModifiedDateTime ?? null,
            tooLarge: !i.folder && (i.size ?? 0) > MAX_DOCUMENT_BYTES,
          }));
        return {
          items: [
            ...items.filter(i => i.isFolder),
            ...items.filter(i => !i.isFolder),
          ],
        };
      } catch (error) {
        return explainConnect(error, LABEL);
      }
    }),

  /** Copy the picked OneDrive files onto a job as documents. The originals are not changed. */
  driveImport: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        folderId: zId.nullable().default(null),
        itemIds: z.array(zGraphId).min(1).max(MAX_PICK),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "document.upload");
      const d = await db();
      await assertFolderOnJob(d, input.projectId, input.folderId);
      const filed: string[] = [],
        skipped: { name: string; reason: string }[] = [];
      try {
        const access = await token(ctx.user.id);
        for (const itemId of [...new Set(input.itemIds)]) {
          const item = await graphGet<DriveItem>(
            access,
            `/me/drive/items/${graphId(itemId)}`,
            { $select: "id,name,size,folder,file" }
          );
          const name = fileName(item.name ?? "file");
          if (item.folder) {
            skipped.push({
              name,
              reason: "Folders are not copied; open it and pick files.",
            });
            continue;
          }
          if ((item.size ?? 0) > MAX_DOCUMENT_BYTES) {
            skipped.push({ name, reason: "Larger than 25 MB." });
            continue;
          }
          const bytes = await graphBytes(
            access,
            `/me/drive/items/${graphId(itemId)}/content`,
            MAX_DOCUMENT_BYTES
          );
          const id = await storeNewDocument({
            projectId: input.projectId,
            folderId: input.folderId,
            name: withoutExtension(name),
            category: "other",
            fileName: name,
            mimeType: item.file?.mimeType || "application/octet-stream",
            bytes,
            notes: "Copied from OneDrive",
            userId: ctx.user.id,
          });
          filed.push(name);
          await logActivity(ctx, {
            projectId: input.projectId,
            entityType: "document",
            entityId: id,
            action: "upload",
            summary: `copied ${name} from OneDrive`,
          });
        }
      } catch (error) {
        // What was filed before the failure stays filed; say how far it got.
        if (!filed.length) return explainConnect(error, LABEL);
        skipped.push({
          name: "The rest",
          reason: "Microsoft 365 stopped answering part way through.",
        });
      }
      return { filed, skipped };
    }),

  /** Recent mail, or mail matching a search, for the picker. Subjects and senders only. */
  mailSearch: protectedProcedure
    .input(z.object({ query: z.string().trim().max(200).default("") }))
    .query(async ({ ctx, input }) => {
      try {
        const access = await token(ctx.user.id);
        const select =
          "id,subject,from,receivedDateTime,hasAttachments,bodyPreview";
        const page = await graphGet<{ value?: Message[] }>(
          access,
          "/me/messages",
          input.query
            ? {
                $select: select,
                $top: "25",
                // Quoted, so the text is searched for as written and cannot add its own operators.
                $search: `"${input.query.replace(/["\\]/g, " ")}"`,
              }
            : {
                $select: select,
                $top: "25",
                $orderby: "receivedDateTime desc",
              },
          input.query ? { ConsistencyLevel: "eventual" } : undefined
        );
        return {
          messages: (page.value ?? [])
            .filter(m => m.id)
            .map(m => ({
              id: m.id!,
              subject: (m.subject || "(no subject)").slice(0, 300),
              from: (
                m.from?.emailAddress?.name ||
                m.from?.emailAddress?.address ||
                ""
              ).slice(0, 200),
              receivedAt: m.receivedDateTime ?? null,
              hasAttachments: !!m.hasAttachments,
              preview: (m.bodyPreview ?? "").slice(0, 200),
            })),
        };
      } catch (error) {
        return explainConnect(error, LABEL);
      }
    }),

  /**
   * File one email on a job: the message itself as an .eml document under Correspondence, and, when
   * asked, each attachment as its own document beside it. The mailbox is not changed.
   */
  mailFile: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        folderId: zId.nullable().default(null),
        messageId: zGraphId,
        withAttachments: z.boolean().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "document.upload");
      const d = await db();
      await assertFolderOnJob(d, input.projectId, input.folderId);
      const filed: string[] = [],
        skipped: { name: string; reason: string }[] = [];
      try {
        const access = await token(ctx.user.id);
        const id = graphId(input.messageId);
        const message = await graphGet<Message>(access, `/me/messages/${id}`, {
          $select: "id,subject,from,receivedDateTime,hasAttachments",
        });
        const subject = fileName(message.subject || "Email");
        const sender =
          message.from?.emailAddress?.name ||
          message.from?.emailAddress?.address ||
          "unknown sender";
        const received = message.receivedDateTime?.slice(0, 10) ?? "";
        const note = `Email from ${sender}${received ? `, received ${received}` : ""}`;
        const mime = await graphBytes(
          access,
          `/me/messages/${id}/$value`,
          MAX_DOCUMENT_BYTES
        );
        const documentId = await storeNewDocument({
          projectId: input.projectId,
          folderId: input.folderId,
          name: subject,
          category: "correspondence",
          fileName: `${subject}.eml`,
          mimeType: "message/rfc822",
          bytes: mime,
          notes: note,
          userId: ctx.user.id,
        });
        filed.push(`${subject}.eml`);
        await logActivity(ctx, {
          projectId: input.projectId,
          entityType: "document",
          entityId: documentId,
          action: "upload",
          summary: `filed email "${subject}" from ${sender}`,
        });
        if (input.withAttachments && message.hasAttachments) {
          const list = await graphGet<{ value?: Attachment[] }>(
            access,
            `/me/messages/${id}/attachments`,
            { $select: "id,name,size,contentType,isInline", $top: "50" }
          );
          for (const listed of list.value ?? []) {
            const name = fileName(listed.name ?? "attachment");
            // Signature logos and other pictures inside the message body are part of the .eml already.
            if (listed.isInline) continue;
            if (listed["@odata.type"] !== "#microsoft.graph.fileAttachment") {
              skipped.push({
                name,
                reason: "Not a file (a linked or forwarded item).",
              });
              continue;
            }
            if ((listed.size ?? 0) > MAX_DOCUMENT_BYTES) {
              skipped.push({ name, reason: "Larger than 25 MB." });
              continue;
            }
            const full = await graphGet<Attachment>(
              access,
              `/me/messages/${id}/attachments/${graphId(listed.id ?? "")}`
            );
            if (!full.contentBytes) {
              skipped.push({
                name,
                reason: "Microsoft 365 returned it empty.",
              });
              continue;
            }
            await storeNewDocument({
              projectId: input.projectId,
              folderId: input.folderId,
              name: withoutExtension(name),
              category: "correspondence",
              fileName: name,
              mimeType: listed.contentType || "application/octet-stream",
              bytes: Buffer.from(full.contentBytes, "base64"),
              notes: `Attachment to "${subject}". ${note}`,
              userId: ctx.user.id,
            });
            filed.push(name);
          }
        }
      } catch (error) {
        if (!filed.length) return explainConnect(error, LABEL);
        skipped.push({
          name: "The rest",
          reason: "Microsoft 365 stopped answering part way through.",
        });
      }
      return { filed, skipped };
    }),

  /** The jobs this person keeps on their Outlook calendar, and what each would send. */
  calendar: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const visible = await visibleProjects(ctx);
    const mine = await d
      .select()
      .from(calendarSubscriptions)
      .where(
        and(
          eq(calendarSubscriptions.userId, ctx.user.id),
          eq(calendarSubscriptions.provider, "microsoft")
        )
      );
    const jobs = visible.length
      ? await d
          .select({
            id: projects.id,
            code: projects.code,
            name: projects.name,
            state: projects.state,
          })
          .from(projects)
          .where(inArray(projects.id, visible))
      : [];
    return {
      jobs: jobs
        .filter(
          j => j.state === "active" || mine.some(s => s.projectId === j.id)
        )
        .sort((a, b) =>
          `${a.code ?? ""} ${a.name}`.localeCompare(`${b.code ?? ""} ${b.name}`)
        )
        .map(j => {
          const subscription = mine.find(s => s.projectId === j.id);
          return {
            id: j.id,
            code: j.code,
            name: j.name,
            on: !!subscription,
            lastSyncAt: subscription?.lastSyncAt ?? null,
            lastSyncError: subscription?.lastSyncError ?? null,
          };
        }),
    };
  }),

  /** Put a job on, or take it off, this person's Outlook calendar. Turning it on syncs at once. */
  calendarSet: protectedProcedure
    .input(z.object({ projectId: zId, on: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      requireProvider("microsoft");
      if (!input.on) {
        await removeJobCalendar(ctx.user.id, input.projectId);
        return { on: false as const };
      }
      const d = await db();
      await d
        .insert(calendarSubscriptions)
        .values({
          userId: ctx.user.id,
          provider: "microsoft",
          projectId: input.projectId,
        })
        .onDuplicateKeyUpdate({ set: { projectId: input.projectId } });
      try {
        return {
          on: true as const,
          ...(await runSubscription(ctx.user.id, input.projectId)),
        };
      } catch (error) {
        return explainConnect(error, LABEL);
      }
    }),

  /** Sync one job's calendar now. */
  calendarSync: protectedProcedure
    .input(z.object({ projectId: zId }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      const [subscription] = await d
        .select({ id: calendarSubscriptions.id })
        .from(calendarSubscriptions)
        .where(
          and(
            eq(calendarSubscriptions.userId, ctx.user.id),
            eq(calendarSubscriptions.provider, "microsoft"),
            eq(calendarSubscriptions.projectId, input.projectId)
          )
        )
        .limit(1);
      if (!subscription) bad("This job is not on your Outlook calendar.");
      try {
        return await runSubscription(ctx.user.id, input.projectId);
      } catch (error) {
        return explainConnect(error, LABEL);
      }
    }),

  /** What a job would put on a calendar, before turning it on. */
  calendarPreview: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const entries = (await jobCalendarEntries(input.projectId)) ?? [];
      return {
        deliveries: entries.filter(e => e.type === "delivery").length,
        milestones: entries.filter(e => e.type === "milestone").length,
      };
    }),
});
