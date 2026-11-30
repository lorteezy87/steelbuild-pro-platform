import { DateInput } from "@/components/ks/Controls";
import { ErrorState, Field, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { dow, downloadCsv } from "./shared";

const PAGE = 100;
const SOURCE: Record<string, string> = {
  crew: "Crew hours",
  timesheet: "Own timesheet",
};

function what(row: {
  action: string;
  hoursBefore: number | null;
  hoursAfter: number | null;
}) {
  if (row.action === "create") return `Added ${row.hoursAfter} h`;
  if (row.action === "delete") return `Removed ${row.hoursBefore} h`;
  return `${row.hoursBefore} h changed to ${row.hoursAfter} h`;
}
const stamp = (value: Date | string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

/** The record of every change to hours: who, when, which worker, job and day, before and after. */
export function CrewHistory() {
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [text, setText] = useState("");
  const filters = { from: from ?? undefined, to: to ?? undefined };
  const query = trpc.crew.history.useInfiniteQuery(
    { ...filters, limit: PAGE },
    {
      getNextPageParam: last =>
        last.more ? last.rows[last.rows.length - 1]?.id : undefined,
      refetchOnWindowFocus: false,
    }
  );
  const rows = useMemo(
    () => query.data?.pages.flatMap(page => page.rows) ?? [],
    [query.data]
  );
  const needle = text.trim().toLowerCase();
  const shown = needle
    ? rows.filter(r =>
        `${r.workerName} ${r.projectLabel} ${r.actorName}`
          .toLowerCase()
          .includes(needle)
      )
    : rows;

  function exportCsv() {
    downloadCsv(`hours-history-${new Date().toISOString().slice(0, 10)}.csv`, [
      [
        "Changed at",
        "Changed by",
        "Entered through",
        "Worker",
        "Job",
        "Work date",
        "Type",
        "Change",
        "Hours before",
        "Hours after",
      ],
      ...shown.map(r => [
        new Date(r.createdAt).toISOString(),
        r.actorName,
        SOURCE[r.source] ?? r.source,
        r.workerName,
        r.projectLabel,
        r.entryDate,
        r.timeCodeName ?? "",
        r.action === "create"
          ? "Added"
          : r.action === "delete"
            ? "Removed"
            : "Changed",
        r.hoursBefore,
        r.hoursAfter,
      ]),
    ]);
  }

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Work date from" className="w-40">
          <DateInput value={from} onChange={setFrom} />
        </Field>
        <Field label="Work date to" className="w-40">
          <DateInput value={to} onChange={setTo} />
        </Field>
        <Field label="Find a worker, job or who changed it" className="w-72">
          <input
            type="search"
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="Type a name…"
            className="h-9 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm outline-none focus:border-[var(--ks-accent-ink)]"
          />
        </Field>
        {(from || to || text) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFrom(null);
              setTo(null);
              setText("");
            }}
          >
            Clear
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={!shown.length}
          onClick={exportCsv}
        >
          <Download className="size-4" />
          Export shown (CSV)
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Every hour added, changed or removed on the crew hours screen or a
        personal timesheet is recorded here and cannot be edited. Names are kept
        as they were at the time.
      </p>
      {query.isLoading ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} />
      ) : !shown.length ? (
        <div className="ks-panel px-6 py-10 text-center text-sm text-muted-foreground">
          {rows.length
            ? "Nothing in the loaded history matches. Clear the search or load more."
            : "No changes recorded for these dates yet. The history starts with the first hours saved."}
        </div>
      ) : (
        <div className="ks-panel overflow-x-auto">
          <table className="ks-table min-w-[980px]">
            <thead>
              <tr>
                <th>Changed</th>
                <th>By</th>
                <th>Worker</th>
                <th>Job</th>
                <th>Work date</th>
                <th>Type</th>
                <th>Change</th>
                <th>Through</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(r => (
                <tr key={r.id}>
                  <td className="num whitespace-nowrap">
                    {stamp(r.createdAt)}
                  </td>
                  <td>{r.actorName}</td>
                  <td className="font-medium">{r.workerName}</td>
                  <td>{r.projectLabel}</td>
                  <td className="num whitespace-nowrap">
                    {dow(r.entryDate)} {fmtDate(r.entryDate)}
                  </td>
                  <td>{r.timeCodeName ?? "Uncoded"}</td>
                  <td
                    className={`num whitespace-nowrap ${r.action === "delete" ? "text-[var(--ks-red)]" : ""}`}
                  >
                    {what(r)}
                  </td>
                  <td className="text-muted-foreground">
                    {SOURCE[r.source] ?? r.source}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.hasNextPage && (
        <div className="text-center">
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetchingNextPage}
            onClick={() => query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading…" : "Load older changes"}
          </Button>
        </div>
      )}
    </div>
  );
}
