import { useState } from "react";
import { Paperclip } from "lucide-react";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { AddPhotos } from "@/features/photos/AddPhotos";
import { PhotoDrawer } from "@/features/photos/PhotoDrawer";
import { PhotoGrid, type JobPhoto } from "@/features/photos/PhotoGrid";
import { fmtDateTime } from "@/lib/format";
import { FILE_TAB } from "@/lib/links";
import { trpc } from "@/lib/trpc";

export function ReportAttachments({
  projectId,
  reportId,
  canUpload,
}: {
  projectId: number;
  reportId: number;
  canUpload: boolean;
}) {
  const q = trpc.collab.documents.useQuery({
    projectId,
    entityType: "dailyReport",
    entityId: reportId,
  });
  const [editing, setEditing] = useState<JobPhoto | null>(null);
  const docs = q.data ?? [];
  const isPhoto = (d: (typeof docs)[number]) =>
    !!d.latest?.mimeType?.startsWith("image/");
  const photos: JobPhoto[] = docs.filter(isPhoto).map(d => ({
    id: d.id,
    name: d.name,
    url: d.latest!.url,
    location: d.photoLocation,
    ref: d.photoRef,
    note: d.photoNote,
    takenAt: d.takenAt,
    latitude: d.latitude,
    longitude: d.longitude,
    uploadedAt: d.latest!.uploadedAt,
    uploaderName: d.latest!.uploaderName,
  }));
  const files = docs.filter(d => !isPhoto(d));
  return (
    <div className="space-y-3">
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : !docs.length ? (
        <p className="text-muted-foreground">No photos or attachments.</p>
      ) : (
        <>
          {photos.length > 0 && (
            <>
              <p className="text-xs text-muted-foreground">
                {photos.length === 1 ? "1 photo" : `${photos.length} photos`}
              </p>
              <PhotoGrid
                photos={photos}
                onEdit={canUpload ? setEditing : undefined}
              />
            </>
          )}
          {files.map(doc => (
            <a
              key={doc.id}
              href={doc.latest?.url ?? undefined}
              target={FILE_TAB}
              className="block border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2"
            >
              <span className="flex items-center gap-2 text-[var(--ks-accent-ink)]">
                <Paperclip className="size-3.5 shrink-0" />
                <span className="min-w-0 break-words">{doc.name}</span>
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                Rev {doc.currentRevision} ·{" "}
                {fmtDateTime(doc.latest?.uploadedAt)}
              </span>
            </a>
          ))}
        </>
      )}
      {canUpload && <AddPhotos projectId={projectId} reportId={reportId} />}
      {editing && (
        <PhotoDrawer
          key={editing.id}
          projectId={projectId}
          photo={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
