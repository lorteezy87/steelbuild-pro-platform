import { FILE_TAB } from "@/lib/links";
import { useState } from "react";
import { toast } from "sonner";
import { Camera, X } from "lucide-react";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { errMsg, fmtDateTime } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { photoForLog } from "./photoFile";

/** Photos on a log item: take or pick on a phone, shown as a tap-to-open grid. */
export function LogPhotos({ itemId }: { itemId: number }) {
  const q = trpc.wf.photos.useQuery({ itemId });
  const utils = trpc.useUtils();
  const add = trpc.wf.addPhoto.useMutation();
  const remove = trpc.wf.removePhoto.useMutation({
    onSuccess: () => utils.wf.photos.invalidate({ itemId }),
    onError: e => toast.error(errMsg(e)),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const inputId = `log-photos-${itemId}`;

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    let done = 0;
    try {
      for (const [i, file] of files.entries()) {
        setBusy(`Sending photo ${i + 1} of ${files.length}…`);
        await add.mutateAsync({ itemId, file: await photoForLog(file) });
        done++;
      }
      toast.success(done === 1 ? "Photo added." : `${done} photos added.`);
    } catch (error) {
      toast.error(
        `${done ? `${done} added. ` : ""}${errMsg(error)} Try that photo again.`
      );
    } finally {
      setBusy(null);
      await utils.wf.photos.invalidate({ itemId });
    }
  };

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  const photos = q.data?.photos ?? [];
  return (
    <div className="space-y-3">
      {photos.length ? (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {photos.map(p => (
            <li
              key={p.id}
              className="relative overflow-hidden border border-[var(--ks-rule)] bg-[var(--ks-paper)]"
            >
              <a href={p.url} target={FILE_TAB} aria-label={`Open ${p.name}`}>
                <img
                  src={p.url}
                  alt={p.name}
                  loading="lazy"
                  className="h-32 w-full object-cover"
                />
              </a>
              <div className="p-2 text-xs text-muted-foreground">
                {p.uploaderName ?? "Someone"} · {fmtDateTime(p.uploadedAt)}
              </div>
              {p.canRemove && (
                <Button
                  size="icon"
                  variant="secondary"
                  className="absolute top-1 right-1 size-9"
                  aria-label={`Remove photo ${p.name}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ itemId, documentId: p.id })}
                >
                  <X className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">
          No photos yet.
          {q.data?.canAdd && " Add one to show the condition."}
        </p>
      )}
      {q.data?.canAdd && (
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline" disabled={!!busy}>
            <label htmlFor={inputId} className="cursor-pointer">
              <Camera className="size-4" />
              {busy ?? "Add photos"}
            </label>
          </Button>
          <input
            id={inputId}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            disabled={!!busy}
            onChange={e => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void addFiles(files);
            }}
          />
          <span className="text-xs text-muted-foreground">
            Take a photo or pick from your phone. Large photos are shrunk before
            sending.
          </span>
        </div>
      )}
    </div>
  );
}
