/** Level tabs, piece types and find for an uploaded model, drawn over the bottom-left of the 3D model view. */
import { useId, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { importPieceLabel, type ImportedPiece } from "@shared/modelImport";
import {
  findPieces,
  pieceTypeCounts,
  uploadLevels,
  type UploadFilter,
} from "./uploadFilters";

/** How many found pieces are listed; the rest are reached by typing more of the mark. */
const LISTED = 8;

const box =
  "rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)] shadow-md";
const control =
  "min-h-11 rounded-md border px-3 text-[13px] font-medium text-[var(--ks-ink)] transition-colors hover:border-[var(--ks-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]";
const idle = "border-[var(--ks-rule)] bg-[var(--ks-paper)]";
const chosen = "border-[var(--ks-accent)] bg-[var(--ks-accent-soft)]";

export function UploadedModelControls({
  pieces,
  filter,
  onFilter,
  onFind,
  onSelectAll,
}: {
  /** The indexed pieces of the uploads in view. */
  pieces: readonly ImportedPiece[];
  filter: UploadFilter;
  onFilter: (next: UploadFilter) => void;
  /** Select one piece and bring it into view. */
  onFind: (key: string) => void;
  /** Select every found piece. */
  onSelectAll: (keys: string[]) => void;
}) {
  const findId = useId(),
    typesId = useId();
  const [query, setQuery] = useState("");
  const [typesOpen, setTypesOpen] = useState(false);
  const levels = useMemo(() => uploadLevels(pieces), [pieces]);
  const types = useMemo(() => pieceTypeCounts(pieces), [pieces]);
  const found = useMemo(() => findPieces(pieces, query), [pieces, query]);
  const searching = query.trim().length > 0;
  // The list closes once a piece is chosen, so it does not sit over the piece's card.
  const pickFound = (key: string) => {
    setQuery("");
    onFind(key);
  };
  const off = new Set(filter.off);
  const hidden = types.filter(t => off.has(t.key)).length;
  return (
    <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 flex max-w-[calc(100%-20px)] flex-col items-start gap-2 text-[13px]">
      {searching && (
        <section
          aria-label="Found pieces"
          aria-live="polite"
          className={cn(
            box,
            "pointer-events-auto w-[min(300px,100%)] space-y-1 p-2"
          )}
        >
          <p className="px-1 text-[12px] text-muted-foreground">
            {found.length === 0
              ? "No piece has that mark, name or profile."
              : found.length > LISTED
                ? `${found.length.toLocaleString("en-US")} found. Showing the first ${LISTED}.`
                : `${found.length} found.`}
          </p>
          {found.slice(0, LISTED).map(p => (
            <button
              key={p.key}
              type="button"
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded px-2 text-left hover:bg-[var(--ks-surface)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
              onClick={() => pickFound(p.key)}
            >
              <b className="num min-w-0 break-words">{importPieceLabel(p)}</b>
              <span className="shrink-0 text-[12px] text-muted-foreground">
                {[p.profile, p.storey].filter(Boolean).join(" · ")}
              </span>
            </button>
          ))}
          {found.length > 1 && (
            <button
              type="button"
              className={cn(control, idle, "w-full")}
              onClick={() => {
                setQuery("");
                onSelectAll(found.map(p => p.key));
              }}
            >
              Select all {found.length.toLocaleString("en-US")}
            </button>
          )}
        </section>
      )}
      {typesOpen && !searching && (
        <fieldset
          id={typesId}
          className={cn(box, "pointer-events-auto w-[min(260px,100%)] p-2")}
        >
          <legend className="sr-only">Piece types shown</legend>
          {types.map(t => (
            <label
              key={t.key}
              className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded px-2 hover:bg-[var(--ks-surface)]"
            >
              <input
                type="checkbox"
                className="size-4 accent-[var(--ks-accent)]"
                checked={!off.has(t.key)}
                onChange={e =>
                  onFilter({
                    ...filter,
                    off: e.target.checked
                      ? filter.off.filter(k => k !== t.key)
                      : [...filter.off, t.key],
                  })
                }
              />
              <span className="min-w-0 flex-1">{t.label}</span>
              <span className="num text-[12px] text-muted-foreground">
                {t.count.toLocaleString("en-US")}
              </span>
            </label>
          ))}
          {hidden > 0 && (
            <button
              type="button"
              className={cn(control, idle, "mt-1 w-full")}
              onClick={() => onFilter({ ...filter, off: [] })}
            >
              Show all types
            </button>
          )}
        </fieldset>
      )}
      <div className="pointer-events-auto flex max-w-full flex-wrap items-end gap-2">
        <div className={cn(box, "flex items-center gap-2 py-0 pl-3 pr-1")}>
          <label htmlFor={findId} className="text-[12px] text-muted-foreground">
            Find
          </label>
          <input
            id={findId}
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Mark or name"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && found.length) pickFound(found[0].key);
              if (e.key === "Escape" && query) {
                e.stopPropagation();
                setQuery("");
              }
            }}
            className="num min-h-11 w-36 bg-transparent text-[13px] text-[var(--ks-ink)] outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ks-accent)]"
          />
        </div>
        {types.length > 1 && (
          <button
            type="button"
            aria-expanded={typesOpen && !searching}
            aria-controls={typesId}
            className={cn(control, hidden ? chosen : idle)}
            onClick={() => {
              setQuery("");
              setTypesOpen(open => !open || searching);
            }}
          >
            {hidden ? `Piece types · ${hidden} hidden` : "Piece types"}
          </button>
        )}
      </div>
      {levels.length > 1 && (
        <div
          role="radiogroup"
          aria-label="Level shown"
          className="pointer-events-auto flex max-w-full gap-1.5 overflow-x-auto"
        >
          {[{ value: null, label: "All levels" }, ...levels].map(level => {
            const on = filter.level === level.value;
            return (
              <button
                key={level.value ?? "all"}
                type="button"
                role="radio"
                aria-checked={on}
                className={cn(
                  control,
                  on ? chosen : idle,
                  "shrink-0 whitespace-nowrap"
                )}
                onClick={() => onFilter({ ...filter, level: level.value })}
              >
                {level.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
