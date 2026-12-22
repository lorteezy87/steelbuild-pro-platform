import { useId, useState } from "react";
import { Camera } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { LocationInput } from "./PhotoFields";
import { uploadSummary, usePhotoUpload } from "./usePhotoUpload";

/** Pick any number of photos and send them with one location; each can be changed afterwards. */
export function AddPhotos({
  projectId,
  reportId,
}: {
  projectId: number;
  /** Attach to this daily report (any file). Left out, the photos go on the job itself. */
  reportId?: number;
}) {
  const id = useId();
  const [location, setLocation] = useState("");
  const [problem, setProblem] = useState("");
  const locations = trpc.photos.locations.useQuery({ projectId });
  const { send, progress } = usePhotoUpload(
    projectId,
    reportId ? { entityType: "dailyReport", entityId: reportId } : undefined
  );
  const add = async (files: File[]) => {
    if (!files.length) return;
    setProblem("");
    const result = await send(files, location);
    if (result.failed.length) setProblem(uploadSummary(result));
    else
      toast.success(
        result.sent === 1 ? "1 file added." : `${result.sent} files added.`
      );
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <Field
          label="Location for these photos"
          className="w-full sm:w-72 sm:flex-none"
        >
          <LocationInput
            value={location}
            onChange={setLocation}
            suggestions={locations.data}
            disabled={!!progress}
          />
        </Field>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={!!progress}
          onClick={() => document.getElementById(id)?.click()}
        >
          <Camera className="size-4" />
          {progress ?? (reportId ? "Add photos / attachments" : "Add photos")}
        </Button>
        <input
          id={id}
          type="file"
          multiple
          accept={reportId ? undefined : "image/*"}
          aria-label={reportId ? "Photos and attachments" : "Photos"}
          className="sr-only"
          tabIndex={-1}
          disabled={!!progress}
          onChange={e => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void add(files);
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        No limit on how many. Set the location first, then pick the photos;
        piece mark and notes can be added to each one after.
      </p>
      {problem && (
        <p role="alert" className="text-sm text-[var(--ks-red-strong)]">
          {problem}
        </p>
      )}
    </div>
  );
}
