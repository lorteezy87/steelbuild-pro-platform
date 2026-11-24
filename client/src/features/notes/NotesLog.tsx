import { ConfirmButton, SimpleSelect } from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { NotebookPen, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Link } from "wouter";
import { toast } from "sonner";

type Note = RouterOutputs["notes"]["list"]["notes"][number];
const MAX = 10_000;

/** Unsent text is kept on this device per notebook, so a reload or a dropped connection does not lose it. */
const draftKey = (scope: string) => `sb-note-draft:${scope}`;
function readDraft(scope: string) {
  try {
    return localStorage.getItem(draftKey(scope)) ?? "";
  } catch {
    return "";
  }
}
function writeDraft(scope: string, text: string) {
  try {
    if (text) localStorage.setItem(draftKey(scope), text);
    else localStorage.removeItem(draftKey(scope));
  } catch {
    /* storage unavailable: the text simply is not kept across a reload */
  }
}

const dayKey = (ts: string | Date) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export function dayHeading(ts: string | Date, now = new Date()) {
  const d = new Date(ts);
  const key = dayKey(d);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const label = d.toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
  return key === dayKey(now)
    ? `Today · ${label}`
    : key === dayKey(yesterday)
      ? `Yesterday · ${label}`
      : label;
}
const timeOf = (ts: string | Date) =>
  new Date(ts).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

/**
 * A running notes log. `projectId`: a job id for that job's notes, null for general notes, undefined for every note
 * (the composer then asks which notebook the new note goes in).
 */
export function NotesLog({
  projectId,
  jobs,
}: {
  projectId?: number | null;
  jobs?: { id: number; code: string; name: string }[];
}) {
  const all = projectId === undefined;
  const [target, setTarget] = useState<string>("general");
  const [filter, setFilter] = useState<string>("all");
  const writeTo: number | null = all
    ? target === "general"
      ? null
      : Number(target)
    : projectId;
  const scope = writeTo == null ? "general" : `job-${writeTo}`;
  const [text, setText] = useState(() => readDraft(scope));
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(
    null
  );
  const box = useRef<HTMLTextAreaElement>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  // Switching notebook swaps in that notebook's unsent text.
  useEffect(() => setText(readDraft(scope)), [scope]);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const listed = all
    ? filter === "all"
      ? undefined
      : filter === "general"
        ? null
        : Number(filter)
    : projectId;
  const q = trpc.notes.list.useQuery(
    {
      ...(listed === undefined ? {} : { projectId: listed }),
      ...(term ? { search: term } : {}),
    },
    { placeholderData: previous => previous }
  );
  const utils = trpc.useUtils();
  const refresh = () => utils.notes.list.invalidate();
  const add = trpc.notes.add.useMutation({ onSuccess: refresh });
  const update = trpc.notes.update.useMutation({
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
    onError: e => toast.error(errMsg(e)),
  });
  const pin = trpc.notes.setPinned.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.notes.remove.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });

  // The box is emptied as soon as a note is sent, so the next note can be typed while the last one saves.
  // If the save fails, the text goes back in the box (ahead of anything typed since) and nothing is lost.
  const latest = useRef(text);
  latest.current = text;
  const save = () => {
    const body = text.trim();
    if (!body) return;
    const sentScope = scope;
    setText("");
    writeDraft(sentScope, "");
    box.current?.focus();
    // mutateAsync, not per-call callbacks: every send gets its own failure handling even when several are in flight.
    add.mutateAsync({ projectId: writeTo, body }).catch(e => {
      toast.error(`Note not saved: ${errMsg(e)}`);
      const current =
        sentScope === scopeRef.current ? latest.current : readDraft(sentScope);
      const restored = [body, current].filter(Boolean).join("\n\n");
      writeDraft(sentScope, restored);
      if (sentScope === scopeRef.current) setText(restored);
    });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  };

  const notes = q.data?.notes ?? [];
  const pinned = notes.filter(n => n.pinned);
  const days = useMemo(() => {
    const groups: { day: string; heading: string; notes: Note[] }[] = [];
    for (const note of notes.filter(n => !n.pinned)) {
      const day = dayKey(note.createdAt);
      const last = groups[groups.length - 1];
      if (last?.day === day) last.notes.push(note);
      else
        groups.push({
          day,
          heading: dayHeading(note.createdAt),
          notes: [note],
        });
    }
    return groups;
  }, [notes]);
  const jobOptions = useMemo(
    () => [
      { value: "general", label: "General notes" },
      ...(jobs ?? []).map(j => ({
        value: String(j.id),
        label: `${j.code} · ${j.name}`,
      })),
    ],
    [jobs]
  );

  const row = (note: Note) => (
    <li
      key={note.id}
      className="group border-b border-[var(--ks-rule)] px-4 py-3 last:border-b-0"
    >
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--ks-muted)]">
        {note.pinned && (
          <Pin
            className="size-3 text-[var(--ks-accent,#2563eb)]"
            aria-label="Pinned"
          />
        )}
        <span className="tabular-nums">
          {note.pinned
            ? `${new Date(note.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${timeOf(note.createdAt)}`
            : timeOf(note.createdAt)}
        </span>
        {all &&
          (note.projectId ? (
            <Link
              href={`/jobs/${note.projectId}/notes`}
              className="rounded border border-[var(--ks-rule)] px-1.5 py-px text-[11px] text-[var(--ks-ink)] hover:underline"
            >
              {note.projectCode ?? `Job ${note.projectId}`}
            </Link>
          ) : (
            <span className="rounded border border-[var(--ks-rule)] px-1.5 py-px text-[11px]">
              General
            </span>
          ))}
        {note.editedAt && (
          <span title={new Date(note.editedAt).toLocaleString()}>edited</span>
        )}
        <span className="ml-auto flex items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={note.pinned ? "Unpin note" : "Pin note"}
            title={note.pinned ? "Unpin" : "Pin to top"}
            disabled={pin.isPending}
            onClick={() => pin.mutate({ id: note.id, pinned: !note.pinned })}
          >
            {note.pinned ? (
              <PinOff className="size-3.5" />
            ) : (
              <Pin className="size-3.5" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="Edit note"
            title="Edit"
            onClick={() => setEditing({ id: note.id, body: note.body })}
          >
            <Pencil className="size-3.5" />
          </Button>
          <ConfirmButton
            variant="ghost"
            size="icon"
            title="Delete this note?"
            body="This cannot be undone."
            confirmLabel="Delete"
            destructive
            onConfirm={() => remove.mutate({ id: note.id })}
          >
            <Trash2 className="size-3.5" aria-label="Delete note" />
          </ConfirmButton>
        </span>
      </div>
      {editing?.id === note.id ? (
        <div className="space-y-2">
          <Textarea
            aria-label="Edit note text"
            autoFocus
            rows={Math.min(
              14,
              Math.max(3, editing.body.split("\n").length + 1)
            )}
            maxLength={MAX}
            value={editing.body}
            onChange={e => setEditing({ id: note.id, body: e.target.value })}
            onKeyDown={e => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (editing.body.trim())
                  update.mutate({ id: note.id, body: editing.body.trim() });
              }
              if (e.key === "Escape") setEditing(null);
            }}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!editing.body.trim() || update.isPending}
              onClick={() =>
                update.mutate({ id: note.id, body: editing.body.trim() })
              }
            >
              Save
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditing(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[var(--ks-ink)]">
          {note.body}
        </p>
      )}
    </li>
  );

  return (
    <div className="space-y-4">
      <Panel
        title={
          <span className="flex items-center gap-2">
            <NotebookPen className="size-4" /> New note
          </span>
        }
        bodyClassName="space-y-2 p-4"
      >
        {all && (
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--ks-muted)]">
            <span>Write in</span>
            <SimpleSelect
              value={target}
              onChange={v => setTarget(v ?? "general")}
              options={jobOptions}
              className="w-72 max-w-full"
              size="sm"
            />
          </div>
        )}
        <Textarea
          ref={box}
          aria-label="New note"
          rows={4}
          maxLength={MAX}
          placeholder="Type a note. It is stamped with the date and time when you save it."
          value={text}
          onChange={e => {
            setText(e.target.value);
            writeDraft(scope, e.target.value);
          }}
          onKeyDown={onKey}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={!text.trim()}>
            Add note
          </Button>
          {add.isPending && (
            <span className="text-[12px] text-[var(--ks-muted)]" role="status">
              Saving…
            </span>
          )}
          <span className="text-[12px] text-[var(--ks-muted)]">
            Ctrl+Enter to save. Only you can see your notes.
          </span>
          {text.length > MAX * 0.9 && (
            <span className="ml-auto text-[12px] tabular-nums text-[var(--ks-muted)]">
              {text.length.toLocaleString()} / {MAX.toLocaleString()}
            </span>
          )}
        </div>
      </Panel>

      <Panel
        title="Notes"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {all && (
              <SimpleSelect
                value={filter}
                onChange={v => setFilter(v ?? "all")}
                options={[
                  { value: "all", label: "All notebooks" },
                  ...jobOptions,
                ]}
                className="w-56"
                size="sm"
              />
            )}
            <Input
              aria-label="Search notes"
              placeholder="Search notes"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="h-8 w-44"
            />
          </div>
        }
      >
        {q.isLoading ? (
          <Loading label="Loading notes…" />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : notes.length === 0 ? (
          <EmptyState
            icon={<NotebookPen className="size-6" />}
            title={term ? "No notes match that search." : "No notes yet."}
            body={
              term
                ? undefined
                : "Write the first one above. Each note is dated, and the newest is on top."
            }
          />
        ) : (
          <div className={cn(q.isFetching && "opacity-80")}>
            {pinned.length > 0 && (
              <section>
                <h3 className="label-caps border-b border-[var(--ks-rule)] bg-[var(--ks-paper)] px-4 py-1.5">
                  Pinned
                </h3>
                <ul>{pinned.map(row)}</ul>
              </section>
            )}
            {days.map(group => (
              <section key={group.day}>
                <h3 className="label-caps border-b border-t border-[var(--ks-rule)] bg-[var(--ks-paper)] px-4 py-1.5 first:border-t-0">
                  {group.heading}
                </h3>
                <ul>{group.notes.map(row)}</ul>
              </section>
            ))}
            {q.data?.more && (
              <p className="px-4 py-3 text-[12px] text-[var(--ks-muted)]">
                Showing the newest {notes.length} notes. Search to find older
                ones.
              </p>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
