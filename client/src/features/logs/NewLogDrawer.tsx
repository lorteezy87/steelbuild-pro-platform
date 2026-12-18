import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { RecordDrawer, SimpleSelect } from "@/components/ks/Controls";
import { ErrorState, Field, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { LogFields } from "./LogFields";
import { photoForLog } from "./photoFile";
import { Camera, X } from "lucide-react";
import { newLogDraft, useLogsInvalidate } from "./model";

export function NewLogDrawer({
  appKey,
  projectId,
  onClose,
  onCreated,
}: {
  appKey: string;
  projectId?: number;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const { canGlobal } = useRefData();
  const app = trpc.wf.app.useQuery({ key: appKey });
  const jobs = trpc.wf.creationJobs.useQuery(undefined, {
    enabled: !projectId && appKey !== "bid",
  });
  const [chosenJob, setChosenJob] = useState<number | null>(projectId ?? null);
  const [draft, setDraft] = useState(newLogDraft);
  const job = trpc.projects.get.useQuery(
    { id: chosenJob ?? 0 },
    { enabled: !!chosenJob }
  );
  const global = app.data?.app.scope === "global";
  const canCreate = global
    ? canGlobal("bid.manage")
    : !!job.data?.privileges.includes("log.create");
  const canFinancial = global
    ? canGlobal("bid.manage")
    : !!job.data?.canFinancials;
  const defs = (app.data?.fieldDefs ?? []).filter(
    d => !d.isFinancial || canFinancial
  );
  const invalidate = useLogsInvalidate();
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  useEffect(
    () => () => photosRef.current.forEach(p => URL.revokeObjectURL(p.url)),
    []
  );
  const addPhoto = trpc.wf.addPhoto.useMutation();
  const create = trpc.wf.create.useMutation({
    onSuccess: async r => {
      let sent = 0;
      try {
        for (const [i, p] of photos.entries()) {
          setSending(`Sending photo ${i + 1} of ${photos.length}…`);
          await addPhoto.mutateAsync({
            itemId: r.id,
            file: await photoForLog(p.file),
          });
          sent++;
        }
      } catch (error) {
        toast.error(
          `${r.label} was created, but ${photos.length - sent} photo(s) did not send: ${errMsg(error)} Add them on the item.`
        );
      } finally {
        setSending(null);
      }
      await invalidate(chosenJob);
      toast.success(
        sent
          ? `${r.label} created with ${sent} photo(s).`
          : `${r.label} created.`
      );
      onCreated(r.id);
    },
    onError: e => toast.error(errMsg(e)),
  });
  useEffect(() => {
    if (!projectId && !chosenJob && jobs.data?.length)
      setChosenJob(jobs.data[0].id);
  }, [jobs.data, projectId, chosenJob]);
  const missing = defs.filter(
    d =>
      d.required &&
      d.fieldType !== "formula" &&
      (draft.customFields[d.key] == null || draft.customFields[d.key] === "")
  );
  return (
    <RecordDrawer
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="Workflow log"
      title={`New ${app.data?.app.name ?? appKey}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={
              !canCreate ||
              !draft.title.trim() ||
              create.isPending ||
              !!sending ||
              missing.length > 0
            }
            onClick={() =>
              create.mutate({
                ...draft,
                appKey,
                projectId: global ? null : chosenJob,
              })
            }
          >
            {sending ?? `Create ${app.data?.app.name ?? "item"}`}
          </Button>
        </div>
      }
    >
      {app.isLoading ? (
        <Loading />
      ) : app.error ? (
        <ErrorState error={app.error} />
      ) : (
        <div className="space-y-4">
          {!projectId && !global && (
            <Field label="Job">
              <SimpleSelect
                value={chosenJob ? String(chosenJob) : null}
                onChange={v => {
                  setChosenJob(v ? Number(v) : null);
                  setDraft(d => ({
                    ...d,
                    linkedTaskId: null,
                    linkedDeliveryId: null,
                  }));
                }}
                options={(jobs.data ?? []).map(p => ({
                  value: String(p.id),
                  label: `${p.code} · ${p.name}`,
                }))}
              />
              {jobs.error && <ErrorState error={jobs.error} />}
            </Field>
          )}
          {job.error && <ErrorState error={job.error} />}
          {!canCreate && !job.isLoading && (
            <p className="border border-[var(--ks-rule)] bg-[var(--ks-bone)] p-3 text-muted-foreground">
              Choose a job where you have log creation privileges.
            </p>
          )}
          {app.data?.app.description && (
            <p className="text-xs text-muted-foreground">
              {app.data.app.description}
            </p>
          )}
          <LogFields
            draft={draft}
            onChange={setDraft}
            defs={defs}
            editable={canCreate && !create.isPending}
            projectId={global ? null : chosenJob}
            dueDateLabel={app.data?.app.dueDateLabel ?? "Due date"}
          />
          {!global && canCreate && (
            <Field label="Photos">
              <div className="space-y-2">
                {!!photos.length && (
                  <ul className="grid grid-cols-3 gap-2">
                    {photos.map((p, i) => (
                      <li key={p.url} className="relative">
                        <img
                          src={p.url}
                          alt={p.file.name}
                          className="h-20 w-full border border-[var(--ks-rule)] object-cover"
                        />
                        <Button
                          size="icon"
                          variant="secondary"
                          className="absolute top-1 right-1 size-9"
                          aria-label={`Remove ${p.file.name}`}
                          disabled={create.isPending || !!sending}
                          onClick={() => {
                            URL.revokeObjectURL(p.url);
                            setPhotos(ps => ps.filter((_, j) => j !== i));
                          }}
                        >
                          <X className="size-4" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <Button asChild size="sm" variant="outline">
                  <label htmlFor="new-log-photos" className="cursor-pointer">
                    <Camera className="size-4" />
                    Add photos
                  </label>
                </Button>
                <input
                  id="new-log-photos"
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={e => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    setPhotos(ps =>
                      [
                        ...ps,
                        ...files.map(file => ({
                          file,
                          url: URL.createObjectURL(file),
                        })),
                      ].slice(0, 20)
                    );
                  }}
                />
              </div>
            </Field>
          )}
          {!!missing.length && (
            <p className="text-xs text-muted-foreground">
              Required: {missing.map(d => d.label).join(", ")}.
            </p>
          )}
        </div>
      )}
    </RecordDrawer>
  );
}
