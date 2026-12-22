import { createHash } from "node:crypto";
import { z } from "zod";
import { documents, documentVersions } from "../../drizzle/schema";
import { db } from "../db";
import { storagePut } from "../storage";
import { bad } from "../routers/_util";
import { photoDetails } from "../../shared/photoDetails";
import { photoColumns } from "./jobPhotos";
import { lockReport, assertReportTransition } from "./dailyPosting";
import { withOperationReceipt } from "./offlineOperations";

export const MAX_REPORT_PHOTO_BYTES = 8 * 1024 * 1024;
export const reportPhotoInput = z.object({
  operationId: z.string().uuid(),
  projectId: z.number().int().positive(),
  reportId: z.number().int().positive(),
  details: photoDetails.optional(),
  file: z.object({
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    base64: z
      .string()
      .min(1)
      .max(Math.ceil(MAX_REPORT_PHOTO_BYTES / 3) * 4),
    sha256: z
      .string()
      .regex(/^[a-fA-F0-9]{64}$/)
      .transform(v => v.toLowerCase()),
  }),
});
export function decodeReportPhoto(
  file: z.infer<typeof reportPhotoInput>["file"]
) {
  if (file.base64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(file.base64))
    bad("Photo encoding is invalid");
  const bytes = Buffer.from(file.base64, "base64");
  if (bytes.toString("base64") !== file.base64)
    bad("Photo encoding is invalid");
  if (!bytes.length || bytes.length > MAX_REPORT_PHOTO_BYTES)
    bad("Photo must be between 1 byte and 8 MB");
  if (createHash("sha256").update(bytes).digest("hex") !== file.sha256)
    bad("Photo checksum mismatch; retry the original file");
  const mime = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    ? "image/jpeg"
    : bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "image/png"
      : bytes.subarray(0, 4).toString() === "RIFF" &&
          bytes.subarray(8, 12).toString() === "WEBP"
        ? "image/webp"
        : null;
  if (mime !== file.mimeType)
    bad("Photo content does not match its image type");
  return bytes;
}

/** Caller authorizes report creation AND document upload before entering this function. */
export async function uploadReportPhoto(
  userId: number,
  input: z.infer<typeof reportPhotoInput>
) {
  const bytes = decodeReportPhoto(input.file);
  const d = await db();
  const result = await d.transaction(async tx =>
    withOperationReceipt(
      tx,
      {
        userId,
        operationId: input.operationId,
        kind: "dailyReport.photo",
        payload: { ...input, file: { ...input.file, base64: undefined } },
      },
      async () => {
        const report = await lockReport(tx, input.reportId, input.projectId);
        assertReportTransition(report.status, "save");
        const [{ id }] = await tx
          .insert(documents)
          .values({
            projectId: input.projectId,
            entityType: "dailyReport",
            entityId: report.id,
            name: input.file.fileName,
            category: "photos",
            ...photoColumns(input.details),
            currentRevision: "1",
            createdBy: userId,
          })
          .$returningId();
        const extension =
          input.file.mimeType === "image/jpeg"
            ? "jpg"
            : input.file.mimeType === "image/png"
              ? "png"
              : "webp";
        const stored = await storagePut(
          `documents/${input.projectId}/offline/${userId}/${input.operationId}-${input.file.sha256}.${extension}`,
          bytes,
          input.file.mimeType
        );
        await tx.insert(documentVersions).values({
          documentId: id,
          revision: "1",
          fileKey: stored.key,
          url: stored.url,
          fileName: input.file.fileName,
          size: bytes.length,
          mimeType: input.file.mimeType,
          uploadedBy: userId,
        });
        return { id, reportId: report.id, sha256: input.file.sha256 };
      }
    )
  );
  return result.response;
}
