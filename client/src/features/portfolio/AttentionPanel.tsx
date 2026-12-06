import { useState } from "react";
import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import { Panel, EmptyState } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { fmtDate } from "@/lib/format";
import { attentionCounts, type AttentionItem } from "@shared/attention";

/** When the thing is due, in a few characters: how late, today, or the upcoming date. */
function when(item: AttentionItem) {
  if (item.overdueDays == null) return null;
  if (item.overdueDays > 0)
    return (
      <span className="hazard whitespace-nowrap font-medium">
        {item.overdueDays}d late
      </span>
    );
  if (item.overdueDays === 0)
    return <span className="whitespace-nowrap font-medium">Today</span>;
  return (
    <span className="whitespace-nowrap text-muted-foreground">
      {item.date ? fmtDate(item.date) : ""}
    </span>
  );
}

/**
 * The control room's lead: one ranked list of what needs the PM today, across every active job,
 * each row going straight to the record. Most urgent first.
 */
export function AttentionPanel({ items }: { items: AttentionItem[] }) {
  const [showAll, setShowAll] = useState(false);
  const counts = attentionCounts(items);
  const shown = showAll ? items : items.slice(0, 6);

  return (
    <Panel
      title="Needs attention"
      actions={
        counts.total > 0 ? (
          <div className="flex items-center gap-1">
            {counts.high > 0 && (
              <Pill tone="red" dot>
                {counts.high} now
              </Pill>
            )}
            {counts.medium > 0 && (
              <Pill tone="amber" dot>
                {counts.medium} soon
              </Pill>
            )}
          </div>
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <EmptyState
          title="All clear"
          body="Nothing across your active jobs needs action right now."
          className="py-7"
        />
      ) : (
        <>
          <ul className="divide-y divide-[var(--ks-rule-soft)]">
            {shown.map(item => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  className="flex min-h-11 items-center gap-3 px-1 py-2 hover:bg-[var(--ks-bone)]"
                >
                  <span
                    aria-hidden
                    className={`size-2 shrink-0 rounded-full ${
                      item.severity === "high"
                        ? "bg-[var(--ks-red)]"
                        : item.severity === "medium"
                          ? "bg-[var(--ks-amber)]"
                          : "bg-[var(--ks-muted)]"
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      {item.projectCode && (
                        <span className="num shrink-0 text-xs font-semibold text-[var(--ks-accent-ink)]">
                          {item.projectCode}
                        </span>
                      )}
                      <span className="truncate text-sm font-medium text-[var(--ks-ink)]">
                        {item.title}
                      </span>
                    </span>
                    {item.detail && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.detail}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs">{when(item)}</span>
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
          {items.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAll(v => !v)}
              className="mt-1 px-1 text-xs font-medium text-[var(--ks-accent-ink)] hover:underline"
            >
              {showAll ? "Show fewer" : `Show ${items.length - 6} more`}
            </button>
          )}
        </>
      )}
    </Panel>
  );
}
