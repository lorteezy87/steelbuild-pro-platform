import { useState } from "react";
import { toast } from "sonner";
import { ConfirmButton, RecordDrawer } from "@/components/ks/Controls";
import { Button } from "@/components/ui/button";
import { errMsg, fmtDateTime } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { PhotoFields } from "./PhotoFields";
import type { JobPhoto } from "./PhotoGrid";

/** Edit one photo's details, or remove it. Mount with key={photo.id}. */
export function PhotoDrawer({
  projectId,
  photo,
  onClose,
}: {
  projectId: number;
  photo: JobPhoto;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [words, setWords] = useState({
    location: photo.location ?? "",
    ref: photo.ref ?? "",
    note: photo.note ?? "",
  });
  const locations = trpc.photos.locations.useQuery({ projectId });
  const after = (message: string) => ({
    onSuccess: async () => {
      toast.success(message);
      onClose();
      await Promise.all([
        utils.collab.documents.invalidate(),
        utils.photos.invalidate(),
        utils.wf.photos.invalidate(),
      ]);
    },
    onError: (e: unknown) => void toast.error(errMsg(e)),
  });
  const save = trpc.photos.setDetails.useMutation(
    after("Photo details saved.")
  );
  const remove = trpc.collab.removeDocument.useMutation(
    after("Photo removed.")
  );
  const busy = save.isPending || remove.isPending;
  return (
    <RecordDrawer
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="Photo"
      title={photo.name}
      width={520}
      footer={
        <>
          <ConfirmButton
            destructive
            title="Remove this photo?"
            body="It is taken off the job and off the record it was added to."
            confirmLabel="Remove photo"
            disabled={busy}
            onConfirm={() => remove.mutate({ id: photo.id })}
          >
            Remove photo
          </ConfirmButton>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => save.mutate({ id: photo.id, ...words })}
          >
            {save.isPending ? "Saving…" : "Save details"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <img
          src={photo.url}
          alt={photo.note || photo.name}
          className="max-h-80 w-full bg-[var(--ks-bone)] object-contain"
        />
        <PhotoFields
          value={words}
          suggestions={locations.data}
          disabled={busy}
          onChange={patch => setWords(w => ({ ...w, ...patch }))}
        />
        <p className="text-xs text-muted-foreground">
          {photo.takenAt ? `Taken ${fmtDateTime(photo.takenAt)}. ` : ""}
          Added {fmtDateTime(photo.uploadedAt)}
          {photo.uploaderName ? ` by ${photo.uploaderName}` : ""}.
        </p>
      </div>
    </RecordDrawer>
  );
}
