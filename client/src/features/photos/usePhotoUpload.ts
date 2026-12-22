import { useState } from "react";
import { fileToBase64 } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { photoForLog } from "@/features/logs/photoFile";
import { cameraDetails } from "./exif";

const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Sends any number of files one after another. One that fails is named and the rest still go. Photos are
 * shrunk first, after their time and position are read (shrinking drops them).
 */
export function usePhotoUpload(
  projectId: number,
  attachTo?: { entityType: "dailyReport"; entityId: number }
) {
  const utils = trpc.useUtils();
  const upload = trpc.collab.upload.useMutation();
  const [progress, setProgress] = useState<string | null>(null);

  const send = async (files: File[], location: string) => {
    const failed: string[] = [];
    let sent = 0;
    try {
      for (const [i, file] of files.entries()) {
        setProgress(`Sending ${i + 1} of ${files.length}…`);
        try {
          const image = file.type.startsWith("image/");
          if (!image && file.size > MAX_FILE_BYTES)
            throw new Error("File is larger than 25 MB.");
          await upload.mutateAsync({
            projectId,
            ...attachTo,
            name: file.name.slice(0, 255),
            category: image ? "photos" : "other",
            revision: "1",
            photo: image
              ? { ...(await cameraDetails(file)), location }
              : undefined,
            file: image
              ? await photoForLog(file)
              : {
                  fileName: file.name.slice(0, 255),
                  mimeType: file.type || "application/octet-stream",
                  base64: await fileToBase64(file),
                },
          });
          sent++;
        } catch {
          failed.push(file.name);
        }
      }
    } finally {
      setProgress(null);
      await Promise.all([
        utils.collab.documents.invalidate(),
        utils.photos.invalidate(),
      ]);
    }
    return { sent, failed };
  };
  return { send, progress };
}

export const uploadSummary = ({
  sent,
  failed,
}: {
  sent: number;
  failed: string[];
}) =>
  `${sent} of ${sent + failed.length} sent. Not sent: ${failed.join(", ")}. Add ${failed.length === 1 ? "it" : "them"} again; each file can be up to 25 MB.`;
