/**
 * Components found (plan §15): every steel callout the reader identified on each current sheet — members placed in the
 * model, typical members copied from a labeled one, columns, callouts set aside as another view, and labels it could
 * not place — grouped by mark, size and description, with what happened to each. Read-only; click a sheet to open it.
 */
import { useMemo, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { plural, type ReadRec, type SheetLite } from "./domain";
import { ORDER, STATUS_TEXT, componentsFound } from "./componentsFound";

const PER_SHEET = 200;

export function ComponentsFound({
  sheets,
  recs,
  onOpen,
}: {
  sheets: SheetLite[];
  recs: ReadRec[];
  onOpen: (sid: number, rev: number) => void;
}) {
  const all = useMemo(() => componentsFound(sheets, recs), [sheets, recs]);
  const [q, setQ] = useState("");
  const [more, setMore] = useState<Set<string>>(new Set());
  const Q = q.trim().toUpperCase();
  const list = useMemo(
    () =>
      all
        .map(s => ({
          ...s,
          rows: Q
            ? s.rows.filter(r =>
                (r.mark + " " + r.size + " " + r.desc + " " + r.detail)
                  .toUpperCase()
                  .includes(Q)
              )
            : s.rows,
        }))
        .filter(s => s.rows.length),
    [all, Q]
  );
  if (!all.length) return null;
  const total = all.reduce(
    (n, s) => n + ORDER.reduce((m, k) => m + s.counts[k], 0),
    0
  );
  return (
    <section
      className="ks-panel mt-4"
      aria-label="Components found on the drawings"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--ks-rule)] px-3 py-2">
        <div>
          <h3 className="text-[14px] font-semibold">Components found</h3>
          <p className="text-[12px] text-muted-foreground">
            {plural(total, "steel callout")} the reader identified on{" "}
            {plural(all.length, "sheet")}, with what happened to each. Typical
            members copy the mark and size of the labeled member they are drawn
            like — check them on the drawing.
          </p>
        </div>
        <div className="relative ml-auto w-full max-w-[260px]">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Mark, size or description"
            aria-label="Search components found"
            className="h-8 pl-8 text-[13px]"
          />
        </div>
      </div>
      {!list.length && (
        <p className="px-3 py-3 text-[13px] text-muted-foreground">
          Nothing matches “{q.trim()}”.
        </p>
      )}
      {list.map(s => {
        const k = s.sid + "/" + s.rev,
          shown = more.has(k) ? s.rows : s.rows.slice(0, PER_SHEET);
        const summary = ORDER.filter(st => s.counts[st])
          .map(
            st =>
              s.counts[st].toLocaleString("en-US") +
              " " +
              STATUS_TEXT[st].toLowerCase()
          )
          .join(" · ");
        return (
          <details
            key={k}
            open={!!Q}
            className="border-b border-[var(--ks-rule)] last:border-b-0"
          >
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px] hover:bg-[var(--ks-hover,transparent)]">
              <span className="num font-semibold">{s.sheet}</span>
              <span className="text-[12px] text-muted-foreground">
                Rev {s.rev}
              </span>
              <span className="text-[12px] text-muted-foreground">
                {summary}
              </span>
              <button
                type="button"
                className="ml-auto inline-flex items-center gap-1 text-[12px] text-[var(--ks-accent-ink)] hover:underline"
                onClick={e => {
                  e.preventDefault();
                  onOpen(s.sid, s.rev);
                }}
              >
                <ExternalLink className="size-3.5" /> Open drawing
              </button>
            </summary>
            <div className="overflow-x-auto px-3 pb-3">
              <table className="ks-table min-w-[720px]">
                <thead>
                  <tr>
                    <th>Mark</th>
                    <th>Size</th>
                    <th>Description</th>
                    <th className="right">Count</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={i}>
                      <td className="num font-semibold">{r.mark || "—"}</td>
                      <td className="num">{r.size || "—"}</td>
                      <td
                        className="max-w-[260px] truncate text-[12px]"
                        title={r.desc || undefined}
                      >
                        {r.desc || "—"}
                      </td>
                      <td className="right num">{r.n}</td>
                      <td
                        className={cn(
                          "text-[12px]",
                          (r.status === "unplaced" ||
                            r.status === "rejected") &&
                            "text-muted-foreground"
                        )}
                      >
                        {STATUS_TEXT[r.status]}
                        {r.detail && (
                          <span className="text-muted-foreground">
                            {" "}
                            · {r.detail}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {s.rows.length > shown.length && (
                <button
                  type="button"
                  className="mt-2 text-[12px] text-[var(--ks-accent-ink)] hover:underline"
                  onClick={() => setMore(m => new Set(m).add(k))}
                >
                  Show {plural(s.rows.length - shown.length, "more group")}
                </button>
              )}
            </div>
          </details>
        );
      })}
    </section>
  );
}
