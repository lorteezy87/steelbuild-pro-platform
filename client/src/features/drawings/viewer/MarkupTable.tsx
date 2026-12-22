/** Every markup on the sheet in a table docked under the drawing: search, filter, sort, review, export. */
import { downloadCsv } from "@/lib/csv";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  MARK_STATUSES,
  MARK_STATUS_NAMES,
  type MarkStatus,
} from "@shared/marks";
import { ArrowDown, ArrowUp, Download, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  csvRows,
  filterRows,
  markRow,
  sortRows,
  totals,
  type PageScale,
  type SortKey,
} from "./markTable";
import { KIND_NAMES, type Mark } from "./marks";
import { StatusSelect } from "./PropertiesPanel";

const COLS: { key: SortKey; label: string; className?: string }[] = [
  { key: "label", label: "No.", className: "w-14" },
  { key: "type", label: "Type", className: "w-32" },
  { key: "status", label: "Status", className: "w-36" },
  { key: "text", label: "Text" },
  { key: "measure", label: "Measurement", className: "w-32" },
  { key: "page", label: "Rev / page", className: "w-24" },
  { key: "who", label: "By", className: "w-36" },
  { key: "when", label: "Date", className: "w-40" },
];
/** A few hundred rows draw at once; the rest wait for "Show all". */
const FIRST = 300;
const control =
  "h-7 rounded-[3px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[12px] outline-none focus:border-[var(--ks-accent)]";

export function MarkupTable({
  marks,
  pickedIds,
  sheetNumber,
  scaleOf,
  userName,
  canMark,
  onPick,
  onStatus,
  onClose,
}: {
  marks: Mark[];
  pickedIds: Set<number>;
  sheetNumber: string;
  /** the size and scale of a markup's page, or null when that page isn't the one on screen */
  scaleOf: (m: Mark) => PageScale | null;
  userName: (id: number | null) => string;
  canMark: boolean;
  /** `add` keeps what is already selected */
  onPick: (m: Mark, add: boolean) => void;
  onStatus: (m: Mark, s: MarkStatus) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState({ q: "", status: "", type: "" });
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({
    key: "when",
    down: true,
  });
  const [showAll, setShowAll] = useState(false);
  const rows = useMemo(
    () => marks.map(m => markRow(m, scaleOf(m), userName, fmtDateTime)),
    [marks, scaleOf, userName]
  );
  const shown = useMemo(
    () => sortRows(filterRows(rows, f), sort.key, sort.down),
    [rows, f, sort]
  );
  const types = [...new Set(marks.map(m => m.kind))].sort((a, b) =>
    (KIND_NAMES[a] ?? a).localeCompare(KIND_NAMES[b] ?? b)
  );
  const elsewhere = shown.filter(r => r.measure == null).length;
  const sum = totals(shown);
  return (
    <section
      aria-label="Markup table"
      className="z-[4] flex h-[min(280px,42vh)] flex-none flex-col border-t border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)]"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ks-rule)] px-3 py-1.5">
        <h2 className="text-[13px] font-semibold">Markups</h2>
        <input
          type="search"
          aria-label="Search markups"
          placeholder="Search markups"
          value={f.q}
          onChange={e => setF({ ...f, q: e.target.value })}
          className={cn(control, "w-[180px]")}
        />
        <select
          aria-label="Filter by status"
          value={f.status}
          onChange={e => setF({ ...f, status: e.target.value })}
          className={control}
        >
          <option value="">All statuses</option>
          {MARK_STATUSES.map(s => (
            <option key={s} value={s}>
              {MARK_STATUS_NAMES[s]}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by type"
          value={f.type}
          onChange={e => setF({ ...f, type: e.target.value })}
          className={control}
        >
          <option value="">All types</option>
          {types.map(t => (
            <option key={t} value={t}>
              {KIND_NAMES[t] ?? t}
            </option>
          ))}
        </select>
        <span role="status" className="num text-[12px] text-[var(--ks-ink-2)]">
          {shown.length === marks.length
            ? `${marks.length}`
            : `${shown.length} of ${marks.length}`}
          {sum ? ` · ${sum}` : ""}
          {elsewhere
            ? ` · ${elsewhere} measured on other pages, not totalled`
            : ""}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            disabled={!shown.length}
            onClick={() =>
              downloadCsv(
                `${sheetNumber.replace(/[^\w.-]+/g, "_")}-markups.csv`,
                csvRows(shown, sheetNumber)
              )
            }
            className="inline-flex h-7 items-center gap-1.5 rounded-[3px] border border-[var(--ks-rule)] px-2 text-[12px] font-semibold hover:bg-[var(--ks-gray-soft)] disabled:opacity-40"
          >
            <Download className="size-3.5" /> Export CSV
          </button>
          <button
            type="button"
            aria-label="Close markup table"
            title="Close markup table"
            onClick={onClose}
            className="grid size-7 place-items-center rounded-[3px] hover:bg-[var(--ks-gray-soft)]"
          >
            <X className="size-4" />
          </button>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {shown.length ? (
          <table className="w-full min-w-[880px] table-fixed text-left text-[13px]">
            <thead className="sticky top-0 z-[1] bg-[var(--ks-paper)]">
              <tr>
                {COLS.map(c => {
                  const on = sort.key === c.key,
                    Arrow = sort.down ? ArrowDown : ArrowUp;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={
                        on ? (sort.down ? "descending" : "ascending") : "none"
                      }
                      className={cn(
                        "border-b border-[var(--ks-rule)] px-2 py-1 font-semibold",
                        c.className
                      )}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSort({ key: c.key, down: on ? !sort.down : false })
                        }
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        {c.label}
                        {on && <Arrow className="size-3" />}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {(showAll ? shown : shown.slice(0, FIRST)).map(r => {
                const m = r.mark,
                  on = pickedIds.has(m.id);
                return (
                  <tr
                    key={m.id}
                    aria-selected={on}
                    onClick={e =>
                      onPick(m, e.shiftKey || e.ctrlKey || e.metaKey)
                    }
                    className={cn(
                      "cursor-pointer border-b border-[var(--ks-rule)]",
                      on
                        ? "bg-[var(--ks-accent-soft)]"
                        : "hover:bg-[var(--ks-gray-soft)]"
                    )}
                  >
                    <td className="num px-2 py-1 font-semibold">
                      {m.label ?? ""}
                    </td>
                    <td className="px-2 py-1">
                      <button
                        type="button"
                        className="flex w-full items-center gap-1.5 text-left"
                      >
                        <span
                          aria-hidden
                          className="size-2.5 flex-none rounded-full"
                          style={{ background: m.color }}
                        />
                        <span className="truncate">{r.type}</span>
                      </button>
                    </td>
                    <td
                      className="px-2 py-0.5"
                      onClick={e => e.stopPropagation()}
                    >
                      <StatusSelect
                        value={m.status}
                        disabled={!canMark}
                        onChange={s => onStatus(m, s)}
                      />
                    </td>
                    <td className="truncate px-2 py-1" title={r.text}>
                      {r.text}
                    </td>
                    <td className="num truncate px-2 py-1">
                      {r.measure ?? "Other page"}
                    </td>
                    <td className="num px-2 py-1">
                      {m.rev} / {m.page}
                    </td>
                    <td className="truncate px-2 py-1">{r.who}</td>
                    <td className="truncate px-2 py-1">{r.when}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="px-3 py-4 text-[12px] text-[var(--ks-ink-2)]">
            {marks.length
              ? "No markups match."
              : "No markups on this sheet yet."}
          </p>
        )}
        {!showAll && shown.length > FIRST && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="w-full py-2 text-[12px] font-semibold hover:underline"
          >
            Show all {shown.length}
          </button>
        )}
      </div>
    </section>
  );
}
