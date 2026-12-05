import { documents, documentVersions } from "../../drizzle/schema";
import { db } from "../db";
import { storagePut } from "../storage";

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

/**
 * File a new document on a job from bytes the server already holds (a file brought in from an
 * outside service). The same record an upload makes: one document, its first revision, the stored file.
 */
export async function storeNewDocument(input: {
  projectId: number;
  folderId: number | null;
  name: string;
  category: string;
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  notes?: string | null;
  userId: number;
}) {
  if (input.bytes.length > MAX_DOCUMENT_BYTES)
    throw new Error("File is larger than 25 MB");
  const d = await db();
  const [{ id }] = await d
    .insert(documents)
    .values({
      projectId: input.projectId,
      folderId: input.folderId,
      name: input.name.slice(0, 255),
      category: input.category,
      currentRevision: "0",
      createdBy: input.userId,
    })
    .$returningId();
  const safe = input.fileName.replace(/[^\w.-]+/g, "_").slice(-120) || "file";
  const put = await storagePut(
    `documents/${input.projectId}/${id}/${Date.now()}_${safe}`,
    input.bytes,
    input.mimeType
  );
  await d.insert(documentVersions).values({
    documentId: id,
    revision: "0",
    fileKey: put.key,
    url: put.url,
    fileName: input.fileName.slice(0, 255),
    size: input.bytes.length,
    mimeType: input.mimeType.slice(0, 128),
    notes: input.notes?.slice(0, 500) ?? null,
    uploadedBy: input.userId,
  });
  return id;
}
