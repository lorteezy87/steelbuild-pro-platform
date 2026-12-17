import { TriangleAlert } from "lucide-react";

/** Shown under a CPI over 1.5: on a steel job that is a data problem, not a windfall. */
export function CpiCheck({ suspect }: { suspect?: boolean | null }) {
  if (!suspect) return null;
  return (
    <span className="mt-1 flex items-start gap-1 text-[12px] text-[var(--ks-amber)]">
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>
        Check costs: a CPI over 1.5 usually means material, sub or fabricator
        costs or time are not posted yet. Final cost holds at budget.
      </span>
    </span>
  );
}
