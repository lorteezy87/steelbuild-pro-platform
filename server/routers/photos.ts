import { eq } from "drizzle-orm";
import { z } from "zod";
import { documents, documentVersions } from "../../drizzle/schema";
import {
  PHOTO_SOURCES,
  photoText,
  type PhotoSource,
} from "@shared/photoDetails";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { logActivity } from "../services/events";
import { listJobPhotos, photoLocations } from "../services/jobPhotos";
import { bad, zId, zText } from "./_util";

/** The job's photos in one place, whichever record they were added to. */
export const photosRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        search: zText(100).optional(),
        location: zText(160).nullable().optional(),
        source: z
          .enum(Object.keys(PHOTO_SOURCES) as [PhotoSource, ...PhotoSource[]])
          .nullable()
          .optional(),
        since: z.date().nullable().optional(),
        before: z.date().nullable().optional(),
        limit: z.number().int().min(1).max(500).default(24),
      })
    )
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      return listJobPhotos(input);
    }),

  locations: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      return photoLocations(input.projectId);
    }),

  /** Change what a photo says about itself. The picture, its time and its position are never changed. */
  setDetails: protectedProcedure
    .input(photoText.extend({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [row] = await d
        .select({
          projectId: documents.projectId,
          name: documents.name,
          isDeleted: documents.isDeleted,
          mimeType: documentVersions.mimeType,
        })
        .from(documents)
        .innerJoin(
          documentVersions,
          eq(documentVersions.documentId, documents.id)
        )
        .where(eq(documents.id, input.id))
        .limit(1);
      if (!row || row.isDeleted) bad("Photo not found");
      await requireJobModule(ctx, row.projectId, "document.upload");
      if (!row.mimeType?.startsWith("image/")) bad("That file is not a photo");
      await d
        .update(documents)
        .set({
          photoLocation: input.location ?? null,
          photoRef: input.ref ?? null,
          photoNote: input.note ?? null,
        })
        .where(eq(documents.id, input.id));
      await logActivity(ctx, {
        projectId: row.projectId,
        entityType: "document",
        entityId: input.id,
        action: "update",
        summary: `changed the photo details of ${row.name}`,
      });
      return { ok: true };
    }),
});
