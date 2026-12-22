import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { documents, documentVersions, users } from "../../drizzle/schema";
import { db } from "../db";
import { privateStoragePath } from "../privateStorage";
import { storagePut } from "../storage";
import { sharedHosting } from "../tenancy";
import { bad } from "../routers/_util";
import { MAX_REPORT_PHOTO_BYTES, decodeReportPhoto } from "./dailyReportPhotos";

/**
 * Photos on a job log item (RFI, safety observation, delivery issue, punch item...).
 * Stored as documents with entityType "logItem" and category "photos", so they also
 * show in the job's Documents under Photos. Images only; the client shrinks them first.
 */
export const LOG_PHOTO_ENTITY = "logItem";
export const MAX_LOG_PHOTOS = 20;
export const MAX_LOG_PHOTO_BYTES = MAX_REPORT_PHOTO_BYTES;

export const logPhotoFile = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64: z
    .string()
    .min(1)
    .max(Math.ceil(MAX_LOG_PHOTO_BYTES / 3) * 4),
  sha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .transform(v => v.toLowerCase()),
});

export function servedUrl(fileKey: string, url: string) {
  if (!sharedHosting()) return url;
  try {
    privateStoragePath(fileKey);
    return `/manus-storage/${fileKey.split("/").map(encodeURIComponent).join("/")}`;
  } catch {
    return "";
  }
}

export async function listLogPhotos(projectId: number, itemId: number) {
  const d = await db();
  const docs = await d
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.projectId, projectId),
        eq(documents.entityType, LOG_PHOTO_ENTITY),
        eq(documents.entityId, itemId),
        eq(documents.isDeleted, false)
      )
    )
    .orderBy(desc(documents.createdAt), desc(documents.id));
  if (!docs.length) return [];
  const versions = await d
    .select({ v: documentVersions, uploader: users.name })
    .from(documentVersions)
    .leftJoin(users, eq(users.id, documentVersions.uploadedBy))
    .where(
      inArray(
        documentVersions.documentId,
        docs.map(x => x.id)
      )
    )
    .orderBy(desc(documentVersions.uploadedAt), desc(documentVersions.id));
  return docs.flatMap(doc => {
    const v = versions.find(x => x.v.documentId === doc.id);
    if (!v || !v.v.mimeType?.startsWith("image/")) return [];
    return [
      {
        id: doc.id,
        name: doc.name,
        url: servedUrl(v.v.fileKey, v.v.url),
        sha256: v.v.notes?.startsWith("sha256:") ? v.v.notes.slice(7) : null,
        uploadedAt: v.v.uploadedAt,
        uploadedBy: v.v.uploadedBy,
        uploaderName: v.uploader,
      },
    ];
  });
}

/**
 * Attach one photo. A retry of the same bytes on the same item returns the existing
 * photo instead of adding a copy, so a lost connection mid-upload is safe to retry.
 */
export async function addLogPhoto(
  userId: number,
  projectId: number,
  itemId: number,
  file: z.infer<typeof logPhotoFile>
) {
  const bytes = decodeReportPhoto(file);
  const existing = await listLogPhotos(projectId, itemId);
  const dup = existing.find(p => p.sha256 === file.sha256);
  if (dup) return { id: dup.id, duplicate: true };
  if (existing.length >= MAX_LOG_PHOTOS)
    bad(`An item can hold ${MAX_LOG_PHOTOS} photos. Remove one first.`);
  const d = await db();
  const ext =
    file.mimeType === "image/jpeg"
      ? "jpg"
      : file.mimeType === "image/png"
        ? "png"
        : "webp";
  const stored = await storagePut(
    `documents/${projectId}/log/${itemId}/${Date.now()}-${file.sha256.slice(0, 16)}.${ext}`,
    bytes,
    file.mimeType
  );
  const id = await d.transaction(async tx => {
    const [{ id }] = await tx
      .insert(documents)
      .values({
        projectId,
        entityType: LOG_PHOTO_ENTITY,
        entityId: itemId,
        name: file.fileName,
        category: "photos",
        currentRevision: "1",
        createdBy: userId,
      })
      .$returningId();
    await tx.insert(documentVersions).values({
      documentId: id,
      revision: "1",
      fileKey: stored.key,
      url: stored.url,
      fileName: file.fileName,
      size: bytes.length,
      mimeType: file.mimeType,
      notes: `sha256:${file.sha256}`,
      uploadedBy: userId,
    });
    return id;
  });
  return { id, duplicate: false };
}

/** Soft-delete: the file stays in storage and the record stays for audit. */
export async function removeLogPhoto(
  projectId: number,
  itemId: number,
  documentId: number
) {
  const d = await db();
  const [doc] = await d
    .select()
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);
  if (
    !doc ||
    doc.isDeleted ||
    doc.projectId !== projectId ||
    doc.entityType !== LOG_PHOTO_ENTITY ||
    doc.entityId !== itemId
  )
    bad("Photo not found on this item");
  await d
    .update(documents)
    .set({ isDeleted: true })
    .where(eq(documents.id, documentId));
  return doc!;
}
