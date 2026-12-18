import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Sparkles, X } from "lucide-react";
import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { shrinkPhoto, type DailyDraft, type DraftPhoto } from "./aiDraft";

const MAX_PHOTOS = 6;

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
  onDraft,
}: {
  /** The saved report, if any: its attached photos are read too. */
  reportId: number | null;
  /** Photos picked here. The form attaches them to the report when it is saved. */
  photos: DraftPhoto[];
  setPhotos: (update: (p: DraftPhoto[]) => DraftPhoto[]) => void;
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
  const busy = reading || start.isPending || !!pendingId;

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    setReading(true);
    try {
      const room = MAX_PHOTOS - photos.length;
      const picked = Array.from(files)
        .filter(f => f.type.startsWith("image/"))
        .slice(0, room);
      const next: DraftPhoto[] = [];
      for (const file of picked)
        next.push({
          name: file.name,
          file,
          operationId: crypto.randomUUID(),
          ...(await shrinkPhoto(file)),
        });
      setPhotos(p => [...p, ...next]);
      if (files.length > room)
        setError(`Up to ${MAX_PHOTOS} photos. The rest were left out.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const draft = () => {
    setError("");
    setOutcome(null);
    start.mutate({
      projectId,
      reportId,
      reportDate,
      notes,
      photos: photos.map(({ mimeType, base64 }) => ({ mimeType, base64 })),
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
        <ul className="flex flex-wrap gap-2" aria-label="Photos for the draft">
          {photos.map((p, i) => (
            <li
              key={`${p.name}-${i}`}
              className="flex items-center gap-1 border border-[var(--ks-rule)] py-1 pl-2 text-xs"
            >
              <span className="max-w-40 truncate">{p.name}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-11"
                disabled={busy}
                aria-label={`Remove ${p.name}`}
                onClick={() => setPhotos(ph => ph.filter((_, n) => n !== i))}
              >
                <X className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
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
          disabled={busy || photos.length >= MAX_PHOTOS}
          onClick={() => fileRef.current?.click()}
        >
          <Camera className="size-4" />
          {reading ? "Reading photos…" : "Add photos"}
        </Button>
        <Button
          type="button"
          className="min-h-11"
          disabled={busy || (!notes.trim() && !photos.length && !reportId)}
          onClick={draft}
        >
          {busy && !reading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Sparkles className="size-4" />
          )}
          {busy && !reading ? "Drafting the report…" : "Draft the report"}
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
