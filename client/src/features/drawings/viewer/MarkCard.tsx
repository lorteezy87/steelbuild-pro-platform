import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CMP_BOTH, CMP_NEW, CMP_OLD } from "./compare";
import {
  KIND_NAMES,
  MARK_COLORS,
  measureText,
  toPage,
  type Mark,
} from "./marks";

/** Floating card style shared by the viewer's on-sheet panels. */
export const card =
  "absolute z-[3] rounded-[4px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)] shadow-[0_6px_24px_rgba(0,0,0,0.35)]";

type Fields = Partial<Pick<Mark, "points" | "color" | "note">>;

/** The selected markup: what it is, its note and colour, who made it, delete. */
export function MarkCard({
  mark,
  editable,
  W,
  H,
  fpu,
  author,
  onSave,
  onDelete,
  onClose,
}: {
  mark: Mark;
  editable: boolean;
  W: number;
  H: number;
  fpu: number | null;
  author: string;
  onSave: (patch: Fields, verb: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const measured =
    mark.kind === "length" || mark.kind === "area" || mark.kind === "count";
  const pinned = mark.kind === "note" || mark.kind === "text";
  return (
    <div
      className={cn(
        card,
        "bottom-3 right-3 flex w-[320px] max-w-[calc(100vw-24px)] flex-col gap-1.5 px-3 py-2.5"
      )}
    >
      <span className="num text-[12px] font-semibold">
        {mark.label ? mark.label + " · " : ""}
        {KIND_NAMES[mark.kind] ?? mark.kind} · Rev {mark.rev}
        {measured
          ? ` · ${measureText(mark.kind, toPage(mark.points, W, H), fpu)}`
          : ""}
      </span>
      {editable ? (
        <input
          key={mark.id + "|" + (mark.note ?? "")}
          aria-label="Note"
          defaultValue={mark.note ?? ""}
          placeholder="Add a note"
          maxLength={500}
          onKeyDown={e => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={e => {
            const t = e.currentTarget.value.trim();
            if (t !== (mark.note ?? "") && !(mark.kind === "text" && !t))
              onSave({ note: t || null }, "note saved");
          }}
          className="h-[30px] rounded-[3px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[13px] outline-none focus:border-[var(--ks-accent)]"
        />
      ) : (
        <span className="text-[13px] leading-snug">
          {mark.note || "No note."}
        </span>
      )}
      {editable && (
        <span
          role="group"
          aria-label="Colour"
          className="flex items-center gap-1.5"
        >
          {MARK_COLORS.map(c => (
            <button
              key={c.hex}
              type="button"
              aria-label={c.label}
              aria-pressed={mark.color.toUpperCase() === c.hex}
              onClick={() => onSave({ color: c.hex }, "recoloured")}
              className={cn(
                "size-[18px] rounded-full border-2",
                mark.color.toUpperCase() === c.hex
                  ? "border-[var(--ks-ink)]"
                  : "border-[var(--ks-rule)]"
              )}
              style={{ background: c.hex }}
            />
          ))}
          <span className="text-[11px] text-[var(--ks-ink-2)]">
            {pinned
              ? "Drag to move."
              : "Drag to move; drag a square to reshape."}
          </span>
        </span>
      )}
      <span className="text-[11px] text-[var(--ks-ink-2)]">
        {author} · {fmtDateTime(mark.createdAt)}
      </span>
      <span className="flex gap-3 text-[12px] font-semibold">
        {editable && (
          <button
            type="button"
            onClick={onDelete}
            className="text-[var(--ks-red-strong)] hover:underline"
          >
            Delete
          </button>
        )}
        <button type="button" onClick={onClose} className="hover:underline">
          Close
        </button>
      </span>
    </div>
  );
}

/** Key for the revision overlay colours. */
export function OverlayKey({
  oldRev,
  newRev,
  onClose,
}: {
  oldRev: number;
  newRev: number;
  onClose: () => void;
}) {
  const swatch = (color: string) => (
    <span aria-hidden style={{ color }}>
      ■
    </span>
  );
  return (
    <span>
      Overlay of Rev {oldRev} on Rev {newRev}:{" "}
      <b>
        {swatch(CMP_OLD)} only in Rev {oldRev}
      </b>{" "}
      ·{" "}
      <b>
        {swatch(CMP_NEW)} only in Rev {newRev}
      </b>{" "}
      · <b>{swatch(CMP_BOTH)} both</b>. Aligned by the sheet edges.{" "}
      <button type="button" onClick={onClose} className="underline">
        Turn off
      </button>
    </span>
  );
}
