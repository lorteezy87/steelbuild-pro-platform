import { useMemo, useState } from "react";
import type { Lift } from "@shared/lift";
import { fmtTons } from "@/lib/format";
import { hasLiftModelPosition, type LiftModelPiece } from "./modelPieces";

export function ModelPiecesList({
  model,
  lift,
  onToggle,
}: {
  model: LiftModelPiece[];
  lift?: Lift;
  onToggle?: (p: LiftModelPiece) => void;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(50);
  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase();
    return model.filter(
      p =>
        !text ||
        [p.mark, p.size, p.sheet, p.key].join(" ").toLowerCase().includes(text)
    );
  }, [model, search]);
  if (!model.length) return null;
  return (
    <div className="space-y-2">
      <label className="flex flex-col gap-1 text-xs text-[var(--ks-muted)]">
        Find job model pieces
        <input
          type="search"
          value={search}
          onChange={e => {
            setSearch(e.target.value);
            setLimit(50);
          }}
          className="min-h-12 min-w-0 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm text-[var(--ks-ink)]"
          placeholder="Piece mark, name or import"
        />
      </label>
      <p className="text-xs text-[var(--ks-muted)]">
        {filtered.length} matching pieces. IFC geometry is a centre only; verify
        load height and bottom elevation. Missing weights block issue.
      </p>
      <div className="max-h-80 space-y-1 overflow-y-auto">
        {filtered.slice(0, limit).map(p => (
          <button
            type="button"
            key={p.key}
            disabled={!lift || !onToggle}
            aria-pressed={lift?.pieces.some(q => q.key === p.key) ?? false}
            onClick={() => onToggle?.(p)}
            className="flex min-h-12 w-full flex-col justify-center rounded border border-[var(--ks-rule)] px-3 py-2 text-left text-xs hover:bg-[var(--ks-surface)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)] aria-pressed:bg-[var(--ks-accent-soft)] disabled:opacity-60"
          >
            <span className="font-semibold">{p.mark || p.key}</span>
            <span className="text-[var(--ks-muted)]">
              {p.sheet}
              {p.lb != null
                ? ` · ${fmtTons(p.lb / 2000)}`
                : " · Weight unknown"}
              {!hasLiftModelPosition(p)
                ? " · Centre unavailable"
                : p.imported
                  ? " · IFC centre"
                  : ""}
            </span>
          </button>
        ))}
      </div>
      {filtered.length > limit && (
        <button
          type="button"
          className="min-h-12 text-sm underline"
          onClick={() => setLimit(n => n + 50)}
        >
          Show next 50 pieces
        </button>
      )}
    </div>
  );
}
