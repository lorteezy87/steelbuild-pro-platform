import {
  barOnDay,
  HOLD_LABELS,
  type LookaheadDelivery,
  type LookaheadJob,
} from "@shared/lookahead";
import { fmtDate, fmtNum, fmtPct } from "@/lib/format";
import { DELIVERY_STATUSES } from "@shared/domain";
import { cn } from "@/lib/utils";
const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const statusLabel = (status: string) =>
  DELIVERY_STATUSES[status as keyof typeof DELIVERY_STATUSES] ??
  status.replace(/_/g, " ");
export function DeliveryMarkers({
  loads,
  day,
}: {
  loads: LookaheadDelivery[];
  day: string;
}) {
  const markers = loads.flatMap(l =>
    [
      l.needDate === day ? { l, label: "N" } : null,
      l.promisedDate === day ? { l, label: "P" } : null,
    ].filter((m): m is NonNullable<typeof m> => m != null)
  );
  if (!markers.length) return null;
  return (
    <div className="flex flex-wrap justify-center gap-0.5">
      {markers.map(({ l, label }) => (
        <a
          key={`${l.id}-${label}`}
          href={l.href}
          title={`Load ${l.loadNumber} · ${label === "N" ? "Need on site" : "Promised"} ${fmtDate(day)} · ${statusLabel(l.status)} · ${l.risk.replace(/_/g, " ")}`}
          className={cn(
            "rounded-sm border px-0.5 text-xs font-bold leading-4 print:border-neutral-600 print:text-black",
            l.risk === "late"
              ? "border-[var(--ks-red)] text-[var(--ks-red-strong)]"
              : l.risk === "at_risk"
                ? "border-[var(--ks-amber)] text-[var(--ks-ink)]"
                : "border-[var(--ks-rule)] text-[var(--ks-ink)]"
          )}
          aria-label={`Load ${l.loadNumber}, ${label === "N" ? "need on site" : "promised"}, ${statusLabel(l.status)}`}
        >
          {label}
        </a>
      ))}
    </div>
  );
}
export function LookaheadGrid({
  job,
  print = false,
}: {
  job: LookaheadJob;
  print?: boolean;
}) {
  return (
    <div>
      {/* Positioned, so screen-reader-only labels inside the grid scroll with it and cannot widen the page. */}
      <div className={print ? "" : "relative overflow-x-auto"}>
        <table
          className={cn(
            print
              ? "ks-print-table w-full table-fixed"
              : "ks-table w-full min-w-[1320px] table-fixed",
            "lookahead-grid"
          )}
        >
          <colgroup>
            <col style={{ width: print ? "25%" : 270 }} />
            {job.columns.map(c => (
              <col key={c.date} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th rowSpan={2} className="text-left">
                Sequence / task · crew
              </th>
              {[0, 1, 2].map(w => (
                <th key={w} colSpan={7} className="text-center">
                  Week {w + 1} · {fmtDate(job.columns[w * 7]?.date)}
                </th>
              ))}
            </tr>
            <tr>
              {job.columns.map(c => (
                <th
                  key={c.date}
                  title={fmtDate(c.date)}
                  aria-label={fmtDate(c.date)}
                  className={cn(
                    "!px-0.5 text-center",
                    !c.isWorking && "bg-[var(--ks-bone)] print:bg-neutral-100"
                  )}
                >
                  <span>{DAYS[c.weekday]}</span>
                  <br />
                  <span className="num whitespace-nowrap text-xs">
                    {fmtNum(Number(c.date.slice(8, 10)))}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {job.rows.map(row => (
              <tr key={row.id} className="ks-print-avoid-break">
                <td className="!px-2 !py-2 align-top">
                  <a
                    href={row.href}
                    className="font-medium text-[var(--ks-accent-ink)] print:text-black"
                  >
                    {row.wbs ? `${row.wbs} · ` : ""}
                    {row.name}
                  </a>
                  <div className="mt-0.5 text-xs text-[var(--ks-muted)] print:text-neutral-600">
                    {row.kind === "sequence"
                      ? "Sequence"
                      : row.kind === "milestone"
                        ? "Milestone"
                        : "Task"}{" "}
                    · {fmtPct(row.percentComplete)} complete
                  </div>
                  <div className="mt-0.5 text-xs">
                    {row.assignees.map(a => a.name).join(", ") ||
                      "Crew unassigned"}
                  </div>
                  {!!row.holds.length && (
                    <div className="mt-1 text-xs font-semibold text-[var(--ks-red-strong)] print:text-black">
                      ● {fmtNum(row.holds.length)} holds ·{" "}
                      {Array.from(
                        new Set(row.holds.map(h => HOLD_LABELS[h.kind]))
                      ).join(", ")}
                    </div>
                  )}
                </td>
                {job.columns.map(c => (
                  <td
                    key={c.date}
                    className={cn(
                      "!px-0 !py-2 align-middle text-center",
                      !c.isWorking && "bg-[var(--ks-bone)] print:bg-neutral-100"
                    )}
                  >
                    {barOnDay(row, c) && (
                      <div
                        title={`${row.name} · ${fmtDate(c.date)} · ${fmtPct(row.percentComplete)} complete`}
                        className={cn(
                          "mx-px h-3 border-y border-[var(--ks-accent-ink)] bg-[var(--ks-accent-ink)] print:border-neutral-700 print:bg-neutral-300",
                          !!row.holds.length &&
                            "border-[var(--ks-red)] bg-[var(--ks-red-soft)] print:border-neutral-700 print:bg-neutral-200"
                        )}
                      >
                        <span className="sr-only">Scheduled work</span>
                      </div>
                    )}
                    <DeliveryMarkers loads={row.deliveries} day={c.date} />
                  </td>
                ))}
              </tr>
            ))}
            {!!job.deliveries.length && (
              <tr className="ks-print-avoid-break">
                <td className="!px-2 !py-2 font-medium">
                  Job delivery markers
                </td>
                {job.columns.map(c => (
                  <td
                    key={c.date}
                    className={cn(
                      "!px-0 !py-2",
                      !c.isWorking && "bg-[var(--ks-bone)] print:bg-neutral-100"
                    )}
                  >
                    <DeliveryMarkers loads={job.deliveries} day={c.date} />
                  </td>
                ))}
              </tr>
            )}
            {!job.rows.length && (
              <tr>
                <td
                  colSpan={22}
                  className="!py-5 text-center text-[var(--ks-muted)] print:text-neutral-600"
                >
                  No incomplete scheduled work in this window.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!!job.deliveries.length && (
        <div
          className={cn("mt-3 space-y-1", print ? "text-xs" : "px-3 text-xs")}
        >
          <h3 className="font-semibold">Deliveries in the window</h3>
          {job.deliveries.map(l => (
            <div key={l.id}>
              <a href={l.href} className="underline">
                Load {l.loadNumber}
              </a>{" "}
              · Need {fmtDate(l.needDate)} · Promised {fmtDate(l.promisedDate)}{" "}
              · {statusLabel(l.status)} · {l.risk.replace(/_/g, " ")}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export function HoldsList({ job }: { job: LookaheadJob }) {
  const held = job.rows.filter(r => r.holds.length);
  if (!held.length)
    return (
      <p className="text-xs text-[var(--ks-muted)] print:text-neutral-600">
        No holds detected for the scheduled work you can view.
      </p>
    );
  return (
    <ul className="space-y-3">
      {held.map(row => (
        <li key={row.id} className="ks-print-avoid-break">
          <div className="text-xs font-semibold">
            {row.wbs ? `${row.wbs} · ` : ""}
            {row.name}
          </div>
          <ul className="mt-1 space-y-1">
            {row.holds.map(h => (
              <li key={`${h.kind}-${h.sourceId}`} className="text-xs">
                <span className="font-medium">{HOLD_LABELS[h.kind]}</span> ·{" "}
                <a
                  href={h.href}
                  className="text-[var(--ks-accent-ink)] underline print:text-black"
                >
                  {h.reason}
                </a>
                {h.scope === "job" && (
                  <span className="text-[var(--ks-muted)] print:text-neutral-600">
                    {" "}
                    (job-level)
                  </span>
                )}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
export function LookaheadLegend() {
  return (
    <p className="text-xs leading-relaxed text-[var(--ks-muted)] print:text-neutral-600">
      Bars = scheduled working days. Shaded columns = non-working days /
      holidays. N = need on site; P = promised delivery (including non-working
      dates). ● Holds = open RFI, drawing not released, or late / at-risk load.
      Holds are warnings, not a confirmed stop-work instruction.
    </p>
  );
}
