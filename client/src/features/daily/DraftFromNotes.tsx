import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Pencil, Sparkles, X } from "lucide-react";
import { Field, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { cameraDetails } from "@/features/photos/exif";
import {
  LocationInput,
  NO_WORDS,
  PhotoFields,
} from "@/features/photos/PhotoFields";
import {
  MAX_REPORT_PHOTOS,
  PHOTOS_READ_BY_AI,
  shrinkPhoto,
  type DailyDraft,
  type DraftPhoto,
} from "./aiDraft";

export type DraftOutcome = {
  checks: string[];
  added: { crew: number; equipment: number; progress: number; skipped: number };
  photosRead: number;
};

/**
 * The foreman types or dictates the day (the phone keyboard's microphone works here) and adds a few photos;
 * the assistant fills the form below. Nothing is saved until the foreman presses Save.
 */
export function DraftFromNotes({
  projectId,
  reportId,
  reportDate,
  photos,
  setPhotos,
  location,
  setLocation,
  canAttach,
  attaching,
  onDraft,
}: {
  /** The saved report, if any: its attached photos are read too. */
  reportId: number | null;
  /** Photos picked here. The form attaches them to the report when it is saved. */
  photos: DraftPhoto[];
  setPhotos: (update: (p: DraftPhoto[]) => DraftPhoto[]) => void;
  /** The location given to each photo that has none of its own. */
  location: string;
  setLocation: (v: string) => void;
  /** This person may add photos to the report. */
  canAttach: boolean;
  /** "3 of 12" while Save is sending them. */
  attaching: string | null;
  projectId: number;
  reportDate: string;
  /** Puts the draft into the form and reports what was added. */
  onDraft: (draft: DailyDraft) => DraftOutcome;
}) {
  const status = trpc.assistant.status.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const [notes, setNotes] = useState("");
  const [reading, setReading] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<DraftOutcome | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);
  const locations = trpc.photos.locations.useQuery(
    { projectId },
    { enabled: photos.length > 0 }
  );

  const start = trpc.assistant.dailyDraft.start.useMutation({
    onSuccess: r => setPendingId(r.id),
    onError: e => setError(errMsg(e)),
  });
  const poll = trpc.assistant.dailyDraft.get.useQuery(
    { id: pendingId ?? "" },
    {
      enabled: !!pendingId,
      refetchInterval: 2000,
      refetchOnWindowFocus: false,
      gcTime: 0,
      retry: (count, e) =>
        count < 5 &&
        (e as { data?: { code?: string } })?.data?.code !== "NOT_FOUND",
    }
  );
  useEffect(() => {
    if (!pendingId) return;
    const r = poll.data;
    if (r?.status === "done") {
      setPendingId(null);
      setOutcome(onDraft(r.result));
      void utils.assistant.status.invalidate();
    } else if (r?.status === "failed") {
      setPendingId(null);
      setError(r.error.message);
    } else if (poll.error) {
      setPendingId(null);
      setError(errMsg(poll.error));
    }
    // onDraft is a fresh function each render; the answer is applied once, when it arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll.data, poll.error, pendingId]);

  if (!status.data?.enabled || !status.data.configured) return null;
  const busy = reading || start.isPending || !!pendingId || !!attaching;
  const drafting = start.isPending || !!pendingId;

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    setReading(true);
    try {
      const room = MAX_REPORT_PHOTOS - photos.length;
      const picked = Array.from(files)
        .filter(f => f.type.startsWith("image/"))
        .slice(0, room);
      const next: DraftPhoto[] = [];
      for (const file of picked)
        next.push({
          ...NO_WORDS,
          name: file.name,
          file,
          operationId: crypto.randomUUID(),
          camera: await cameraDetails(file),
        });
      setPhotos(p => [...p, ...next]);
      if (files.length > room)
        setError(
          `Up to ${MAX_REPORT_PHOTOS} photos at a time. The rest were left out; add them under Photos & attachments after you save.`
        );
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const draft = async () => {
    setError("");
    setOutcome(null);
    const small: Awaited<ReturnType<typeof shrinkPhoto>>[] = [];
    setReading(true);
    try {
      for (const p of photos.slice(0, PHOTOS_READ_BY_AI))
        small.push(await shrinkPhoto(p.file));
    } catch (e) {
      setError(errMsg(e));
      return;
    } finally {
      setReading(false);
    }
    start.mutate({
      projectId,
      reportId,
      reportDate,
      notes,
      photos: small,
    });
  };

  return (
    <Panel title="Draft from notes" bodyClassName="p-3 space-y-3">
      <p className="text-xs text-muted-foreground">
        Type or dictate the day: who worked, hours, what got set, delays,
        safety. The assistant fills the report below
        {reportId ? " and also looks at the photos already on this report" : ""}
        . Hours and tons are filled only when your notes give them. Nothing is
        saved until you press Save; photos added here are attached to the report
        then.
      </p>
      <label className="block space-y-1">
        <span className="text-sm font-medium">Today&apos;s notes</span>
        <Textarea
          rows={4}
          maxLength={12000}
          value={notes}
          disabled={busy}
          onChange={e => setNotes(e.target.value)}
          placeholder="Mike, Dan, Jose 10 hrs, 2 OT. Set L2 columns C/3 to C/6, bolted seq 3, 24 pcs about 12 tons. Grove 6 hrs, 2 hrs standby for wind. Toolbox talk on tie-off."
        />
      </label>
      {photos.length > 0 && (
        <div className="space-y-2">
          <Field
            label="Location for these photos"
            className="w-full sm:max-w-sm"
          >
            <LocationInput
              value={location}
              onChange={setLocation}
              suggestions={locations.data}
              disabled={busy}
            />
          </Field>
          <ul
            className="divide-y divide-[var(--ks-rule)] border border-[var(--ks-rule)]"
            aria-label="Photos for the draft"
          >
            {photos.map(p => {
              const open = openPhoto === p.operationId;
              const said = [p.location, p.ref, p.note].filter(Boolean);
              return (
                <li key={p.operationId} className="text-xs">
                  <div className="flex items-center gap-1 pl-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-auto min-h-11 min-w-0 flex-1 justify-start px-1 text-left font-normal"
                      aria-expanded={open}
                      aria-label={`Details of ${p.name}`}
                      disabled={busy}
                      onClick={() => setOpenPhoto(open ? null : p.operationId)}
                    >
                      <Pencil className="size-3.5" />
                      <span className="min-w-0 truncate">
                        {p.name}
                        {said.length > 0 && ` · ${said.join(" · ")}`}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-11"
                      disabled={busy}
                      aria-label={`Remove ${p.name}`}
                      onClick={() =>
                        setPhotos(ph =>
                          ph.filter(x => x.operationId !== p.operationId)
                        )
                      }
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                  {open && (
                    <PhotoFields
                      className="px-3 pb-3 pt-1"
                      value={p}
                      suggestions={locations.data}
                      locationPlaceholder={location}
                      disabled={busy}
                      onChange={patch =>
                        setPhotos(ph =>
                          ph.map(x =>
                            x.operationId === p.operationId
                              ? { ...x, ...patch }
                              : x
                          )
                        )
                      }
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">
            {canAttach
              ? `${photos.length} of ${MAX_REPORT_PHOTOS} photos, attached when you save.`
              : "You do not have access to add photos to reports, so these are read for the draft but not attached."}
            {photos.length > PHOTOS_READ_BY_AI &&
              ` The assistant reads the first ${PHOTOS_READ_BY_AI} for the draft.`}
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          aria-label="Add site photos for the draft"
          onChange={e => void addPhotos(e.target.files)}
        />
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy || photos.length >= MAX_REPORT_PHOTOS}
          onClick={() => fileRef.current?.click()}
        >
          <Camera className="size-4" />
          {attaching
            ? `Attaching photo ${attaching}…`
            : reading
              ? "Reading photos…"
              : "Add photos"}
        </Button>
        <Button
          type="button"
          className="min-h-11"
          disabled={busy || (!notes.trim() && !photos.length && !reportId)}
          onClick={() => void draft()}
        >
          {drafting ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Sparkles className="size-4" />
          )}
          {drafting ? "Drafting the report…" : "Draft the report"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--ks-red-strong)]">
          {error}
        </p>
      )}
      {outcome && (
        <div
          role="status"
          className="space-y-2 border border-[var(--ks-rule)] bg-[var(--ks-bone)] p-3 text-sm"
        >
          <p>
            Filled in below: {outcome.added.crew} crew,{" "}
            {outcome.added.equipment} equipment and {outcome.added.progress}{" "}
            progress lines
            {outcome.photosRead
              ? `, from your notes and ${outcome.photosRead} photos`
              : ""}
            .
            {outcome.added.skipped
              ? ` ${outcome.added.skipped} already had a line and were left as you entered them.`
              : ""}{" "}
            Check every line, then save.
          </p>
          {outcome.checks.length > 0 && (
            <>
              <p className="font-medium">Check before you save</p>
              <ul className="list-disc space-y-1 pl-5">
                {outcome.checks.map(c => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
