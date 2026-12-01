import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileStack, Maximize2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ks/Status";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { pendingRev, reviewFacts, type SheetStatus } from "@shared/drawings";
import {
  STATUS_TONE,
  revLabel,
  statusLabel,
  type Rev,
  type Sheet,
} from "./model";
import { thumbForRev, thumbUpload } from "./thumbs";
import { viewRev } from "./viewer/revs";

export type SheetGroup = {
  key: string;
  label?: string | null;
  set: { id: number; number: string; name: string } | null;
  kids: Sheet[];
  all: Sheet[];
};

/** Thumbnails made in this browser for revisions that had none, kept for the session. */
const made = new Map<number, string>();
/** At most two thumbnails are made at once, so a long register does not flood the connection. */
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>(r => waiting.push(r));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** A thumbnail, made from the drawing when the revision has none stored, once the card is on screen. */
function Thumb({
  rev,
  sheetNumber,
  canUpload,
}: {
  rev: Rev | null;
  sheetNumber: string;
  canUpload: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(
    rev ? (rev.thumbUrl ?? made.get(rev.id) ?? null) : null
  );
  const [failed, setFailed] = useState(false);
  const saveThumb = trpc.drawings.saveThumb.useMutation();
  useEffect(() => {
    if (!rev || src || failed) return;
    const node = box.current;
    if (!node) return;
    const abort = new AbortController();
    const seen = new IntersectionObserver(
      entries => {
        if (!entries.some(e => e.isIntersecting)) return;
        seen.disconnect();
        void slot(async () => {
          if (abort.signal.aborted) return;
          const image = await thumbForRev(rev, abort.signal);
          const url = URL.createObjectURL(image);
          made.set(rev.id, url);
          setSrc(url);
          // Store it so nobody's browser has to make it again; only for people who can upload drawings.
          if (canUpload)
            saveThumb.mutate({
              revisionId: rev.id,
              thumb: await thumbUpload(image, `${sheetNumber}-R${rev.number}`),
            });
        }).catch(() => {
          if (!abort.signal.aborted) setFailed(true);
        });
      },
      { rootMargin: "300px" }
    );
    seen.observe(node);
    return () => {
      abort.abort();
      seen.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev?.id, src, failed]);

  return (
    <div
      ref={box}
      className="flex aspect-[17/11] items-center justify-center overflow-hidden border-b border-[var(--ks-rule)] bg-[var(--ks-drawing-paper)]"
    >
      {src && !failed ? (
        <img
          src={src}
          alt={`Sheet ${sheetNumber}`}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="flex flex-col items-center gap-1 text-[11.5px] text-muted-foreground">
          <FileStack className="size-6 opacity-60" />
          {!rev
            ? "No drawing yet"
            : failed
              ? "Preview not available"
              : "Loading preview"}
        </span>
      )}
    </div>
  );
}

function Card({
  x,
  today,
  showCheck,
  picked,
  selected,
  canUpload,
  onPick,
  onOpen,
  onView,
}: {
  x: Sheet;
  today: string;
  showCheck: boolean;
  picked: boolean;
  selected: boolean;
  canUpload: boolean;
  onPick: (shift: boolean) => void;
  onOpen: () => void;
  onView: () => void;
}) {
  const rev = viewRev(x);
  const p = pendingRev(x.revs);
  const late = reviewFacts(x, today).late;
  return (
    <li
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-[4px] border bg-[var(--ks-paper)]",
        selected || picked
          ? "border-[var(--ks-accent)] ring-1 ring-[var(--ks-accent)]"
          : "border-[var(--ks-rule)] hover:border-[var(--ks-ink-2)]"
      )}
    >
      <button
        type="button"
        className="flex flex-col text-left focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
        onClick={e => {
          if (showCheck && e.shiftKey) {
            e.preventDefault();
            onPick(true);
          } else onOpen();
        }}
        aria-label={`${x.sheetNumber} ${x.title}`}
      >
        <Thumb rev={rev} sheetNumber={x.sheetNumber} canUpload={canUpload} />
        <span className="flex flex-col gap-1 px-2.5 py-2">
          <span className="flex items-baseline gap-2">
            <span className="num text-[13px] font-semibold">
              {x.sheetNumber}
            </span>
            <span className="num ml-auto text-[11.5px] text-muted-foreground">
              {revLabel(x)}
              {p && ` → ${p.number}`}
            </span>
          </span>
          <span className="truncate text-[12.5px]" title={x.title}>
            {x.title}
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <Pill
              tone={STATUS_TONE[x.status as SheetStatus] ?? "gray"}
              dot
              hazard={x.status === "HOLD"}
            >
              {statusLabel(x.status)}
            </Pill>
            {late && <Pill tone="red">Late</Pill>}
          </span>
        </span>
      </button>
      {showCheck && (
        <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-[var(--ks-paper)]/90 p-0.5">
          <Checkbox
            checked={picked}
            onClick={e => onPick(e.shiftKey)}
            aria-label={`Select ${x.sheetNumber}`}
          />
        </span>
      )}
      {rev && (
        <button
          type="button"
          onClick={onView}
          aria-label={`View ${x.sheetNumber} full screen`}
          title="View full screen"
          className="absolute right-1.5 top-1.5 rounded-[3px] bg-[var(--ks-paper)]/90 p-1 text-[var(--ks-ink-2)] opacity-0 transition-opacity hover:text-[var(--ks-ink)] focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100"
        >
          <Maximize2 className="size-3.5" />
        </button>
      )}
    </li>
  );
}

/** The drawing register as sheet thumbnails, grouped by set like the list. */
export function SheetGrid({
  groups,
  today,
  collapsed,
  onToggleGroup,
  showCheck,
  canUpload,
  picked,
  onPickGroup,
  onPick,
  onOpen,
  onView,
  onOpenSet,
  selectedId,
  filtering,
}: {
  groups: SheetGroup[];
  today: string;
  collapsed: Record<string, boolean>;
  onToggleGroup: (key: string) => void;
  showCheck: boolean;
  canUpload: boolean;
  picked: Set<number>;
  onPickGroup: (ids: number[], on: boolean) => void;
  onPick: (id: number, shift: boolean) => void;
  onOpen: (id: number) => void;
  onView: (id: number) => void;
  onOpenSet: (id: number) => void;
  selectedId: number | null;
  filtering: boolean;
}) {
  return (
    <div className="space-y-4 p-3">
      {groups.map(g => {
        const isOpen = !collapsed[g.key];
        const ids = g.kids.map(x => x.id);
        const all = ids.length > 0 && ids.every(i => picked.has(i));
        const some = ids.some(i => picked.has(i));
        const name = g.set?.number ?? "unassigned sheets";
        return (
          <section key={g.key} aria-label={g.label ?? g.set?.name ?? name}>
            <div className="mb-2 flex items-center gap-2">
              {showCheck && ids.length > 0 && (
                <Checkbox
                  checked={all ? true : some ? "indeterminate" : false}
                  onCheckedChange={() => onPickGroup(ids, !all)}
                  aria-label={`Select all sheets in ${name}`}
                />
              )}
              <button
                type="button"
                aria-label={(isOpen ? "Collapse " : "Expand ") + name}
                aria-expanded={isOpen}
                onClick={() => onToggleGroup(g.key)}
                className="text-muted-foreground"
              >
                {isOpen ? (
                  <ChevronDown className="size-4" />
                ) : (
                  <ChevronRight className="size-4" />
                )}
              </button>
              {g.label ? (
                <span className="font-medium">{g.label}</span>
              ) : g.set ? (
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-2 hover:underline"
                  onClick={() => onOpenSet(g.set!.id)}
                >
                  <span className="num font-semibold">{g.set.number}</span>
                  <span className="truncate font-medium">{g.set.name}</span>
                </button>
              ) : (
                <span className="font-medium text-muted-foreground">
                  Sheets not in a set
                </span>
              )}
              <span className="text-[12px] text-muted-foreground">
                {filtering && g.kids.length !== g.all.length
                  ? `${g.kids.length} of `
                  : ""}
                {g.all.length} sheet{g.all.length === 1 ? "" : "s"}
              </span>
            </div>
            {isOpen &&
              (g.kids.length ? (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
                  {g.kids.map(x => (
                    <Card
                      key={x.id}
                      x={x}
                      today={today}
                      showCheck={showCheck}
                      picked={picked.has(x.id)}
                      selected={selectedId === x.id}
                      canUpload={canUpload}
                      onPick={shift => onPick(x.id, shift)}
                      onOpen={() => onOpen(x.id)}
                      onView={() => onView(x.id)}
                    />
                  ))}
                </ul>
              ) : (
                g.set && (
                  <p className="text-[12.5px] text-muted-foreground">
                    No sheets in this set yet.
                  </p>
                )
              ))}
          </section>
        );
      })}
    </div>
  );
}
