import { ErrorState, Field, Kpi, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { WeekPicker } from "@/features/time/shared";
import { errMsg, fmtDate, weekStart } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { buildRoster, totalsOf, type RosterDay } from "@shared/crewRoster";
import { buildPayrollWorkbook } from "@shared/payrollWorkbook";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { downloadPayrollWorkbook } from "./payrollExport";
import { dow, downloadCsv, monthDay } from "./shared";

const ALL = "all";
const NO_ROLE = "none";
const hrs = (value: number) => (value ? String(value) : "");

/** One day's hours for one person: the total, with overtime and other jobs called out under it. */
function DayCell({ day, strong }: { day: RosterDay; strong?: boolean }) {
  if (!day.total)
    return <td className="num text-center text-muted-foreground">–</td>;
  const notes = [
    day.overtime ? `${day.overtime} OT` : "",
    day.elsewhere ? `${day.elsewhere} other jobs` : "",
  ].filter(Boolean);
  return (
    <td className="num text-center">
      <div className={strong ? "font-semibold" : "font-medium"}>
        {day.total}
      </div>
      {notes.length ? (
        <div className="text-[11px] leading-tight text-muted-foreground">
          {notes.join(", ")}
        </div>
      ) : null}
    </td>
  );
}

/**
 * The week by worker: everyone in the register, the hours each had on each day across all jobs,
 * and their total for the week. Read-only; hours are typed on the Enter hours tab.
 */
export function CrewRoster() {
  const { today, ref } = useRefData();
  const [picked, setPicked] = useState<string | null>(null);
  const start = picked ?? weekStart(today);
  const [text, setText] = useState("");
  const [role, setRole] = useState(ALL);
  const [job, setJob] = useState(ALL);
  const [everyone, setEveryone] = useState(true);
  const [exporting, setExporting] = useState(false);
  const query = trpc.crew.week.useQuery(
    { weekStart: start },
    { enabled: !!ref, staleTime: 0 }
  );
  const data = query.data;

  // A job picked last week may have no place in this week's list; then every job is shown.
  const jobId =
    job !== ALL && data?.projects.some(p => String(p.id) === job)
      ? Number(job)
      : null;
  // With a job picked, only that job's hours are counted: other jobs drop out of every figure.
  const entries = useMemo(
    () =>
      !data
        ? []
        : jobId === null
          ? data.entries
          : data.entries.filter(e => e.projectId === jobId),
    [data, jobId]
  );
  const roster = useMemo(
    () =>
      data
        ? buildRoster({
            days: data.days,
            workers: data.workers,
            entries,
            elsewhere: jobId === null ? data.elsewhere : [],
            overtimeId: data.codes.overtimeId,
          })
        : null,
    [data, entries, jobId]
  );
  const jobs = useMemo(
    () =>
      [...(data?.projects ?? [])].sort((a, b) =>
        `${a.code ?? ""} ${a.name}`.localeCompare(`${b.code ?? ""} ${b.name}`)
      ),
    [data]
  );
  const roles = useMemo(
    () =>
      Array.from(
        new Set((data?.workers ?? []).map(w => w.role).filter(Boolean))
      ).sort() as string[],
    [data]
  );

  if (query.error) return <ErrorState error={query.error} />;
  if (!data || !roster) return <Loading />;

  const needle = text.trim().toLowerCase();
  const shown = roster.rows.filter(
    row =>
      // On one job, the roster is the people who had hours on it.
      (row.total > 0 || (everyone && jobId === null)) &&
      (role === ALL ||
        (role === NO_ROLE ? !row.worker.role : row.worker.role === role)) &&
      (!needle ||
        `${row.worker.name} ${row.worker.role ?? ""}`
          .toLowerCase()
          .includes(needle))
  );
  const totals = totalsOf(shown, data.days.length);
  const jobLabel = (projectId: number) => {
    const job = data.projects.find(p => p.id === projectId);
    return job ? job.code || job.name : `Job ${projectId}`;
  };

  const fileTag =
    jobId === null
      ? ""
      : `-${jobLabel(jobId)
          .replace(/[^A-Za-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")}`;

  async function exportPayroll() {
    setExporting(true);
    try {
      await downloadPayrollWorkbook(
        buildPayrollWorkbook({
          company: ref?.org.name ?? "",
          days: data!.days,
          rows: shown,
          entries,
          jobs:
            jobId === null
              ? data!.projects
              : data!.projects.filter(p => p.id === jobId),
          codes: data!.codes.all,
          regularId: data!.codes.regularId,
          overtimeId: data!.codes.overtimeId,
          preparedBy: ref?.me.name ?? "",
          preparedOn: today,
        }),
        `crew-hours-payroll-${start}${fileTag}.xlsx`
      );
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setExporting(false);
    }
  }

  function exportCsv() {
    downloadCsv(`weekly-roster-${start}${fileTag}.csv`, [
      [
        "Worker",
        "Job role",
        ...data!.days.map(day => `${dow(day)} ${day}`),
        "Regular",
        "Overtime",
        "Other jobs",
        "Week total",
        "Jobs",
      ],
      ...shown.map(row => [
        row.worker.name,
        row.worker.role ?? "",
        ...row.days.map(d => d.total),
        row.regular,
        row.overtime,
        row.elsewhere,
        row.total,
        row.jobs.map(j => `${jobLabel(j.projectId)} ${j.hours}`).join("; "),
      ]),
      [
        "Total",
        "",
        ...totals.days.map(d => d.total),
        totals.regular,
        totals.overtime,
        totals.elsewhere,
        totals.total,
        "",
      ],
    ]);
  }

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-end gap-3">
        <WeekPicker value={start} today={today} onChange={setPicked} />
        <Field label="Find a worker" className="w-56">
          <input
            type="search"
            value={text}
            onChange={e => setText(e.target.value)}
            placeholder="Name or job role"
            className="h-9 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm outline-none focus:border-[var(--ks-accent-ink)]"
          />
        </Field>
        <Field label="Job role" className="w-52">
          <select
            value={role}
            onChange={e => setRole(e.target.value)}
            className="h-9 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm outline-none focus:border-[var(--ks-accent-ink)]"
          >
            <option value={ALL}>All job roles</option>
            {roles.map(r => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            <option value={NO_ROLE}>No job role set</option>
          </select>
        </Field>
        <Field label="Job" className="w-60">
          <select
            value={jobId === null ? ALL : String(jobId)}
            onChange={e => setJob(e.target.value)}
            data-job-filter
            className="h-9 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm outline-none focus:border-[var(--ks-accent-ink)]"
          >
            <option value={ALL}>All jobs</option>
            {jobs.map(p => (
              <option key={p.id} value={p.id}>
                {p.code ? `${p.code} ${p.name}` : p.name}
              </option>
            ))}
          </select>
        </Field>
        {jobId === null && (
          <label className="flex items-center gap-2 pb-2 text-sm">
            <Checkbox
              checked={everyone}
              onCheckedChange={value => setEveryone(value === true)}
            />
            Show people with no hours
          </label>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!shown.some(r => r.total > 0) || exporting}
            onClick={() => void exportPayroll()}
          >
            <Download className="size-4" />
            {exporting ? "Preparing…" : "Payroll workbook (Excel)"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!shown.length}
            onClick={exportCsv}
          >
            <Download className="size-4" />
            Roster (CSV)
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Kpi
          label="People with hours"
          value={totals.withHours}
          sub={
            jobId === null
              ? `${totals.withoutHours} with none this week`
              : "On this job this week"
          }
        />
        <Kpi
          label="Total hours"
          value={totals.total}
          sub={jobId === null ? "All jobs" : jobLabel(jobId)}
        />
        <Kpi label="Regular hours" value={totals.regular} />
        <Kpi
          label="Overtime hours"
          value={totals.overtime}
          tone={totals.overtime ? "amber" : undefined}
        />
      </div>

      {!shown.length ? (
        <div className="ks-panel px-6 py-10 text-center text-sm text-muted-foreground">
          {jobId !== null && !roster.rows.some(r => r.total > 0)
            ? `Nobody has hours on ${jobLabel(jobId)} this week. Pick another job or week, or choose All jobs.`
            : roster.rows.length
              ? "Nobody matches. Clear the search or the job role, or tick Show people with no hours."
              : "Nobody is in the People register yet. Add people under Admin, then enter their hours on the Enter hours tab."}
        </div>
      ) : (
        <div className="ks-panel overflow-x-auto">
          <table className="ks-table min-w-[1040px]" data-roster>
            <thead>
              <tr>
                <th>Worker</th>
                {data.days.map(day => (
                  <th
                    key={day}
                    className={`text-center ${day === today ? "text-[var(--ks-orange)]" : ""}`}
                  >
                    <div>{dow(day)}</div>
                    <div className="text-[11px] font-normal text-muted-foreground">
                      {monthDay(day)}
                    </div>
                  </th>
                ))}
                <th className="text-right">Regular</th>
                <th className="text-right">OT</th>
                <th className="text-right">Week total</th>
                <th>Jobs</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(row => (
                <tr
                  key={row.worker.id}
                  data-worker={row.worker.name}
                  className={row.total ? "" : "text-muted-foreground"}
                >
                  <td>
                    <div className="font-medium">
                      {row.worker.name}
                      {row.worker.active ? "" : " (inactive)"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {row.worker.role ?? "No job role set"}
                    </div>
                  </td>
                  {row.days.map((day, i) => (
                    <DayCell key={data.days[i]} day={day} />
                  ))}
                  <td className="num text-right">{hrs(row.regular) || "–"}</td>
                  <td className="num text-right">{hrs(row.overtime) || "–"}</td>
                  <td className="num text-right font-semibold" data-week-total>
                    {row.total || "–"}
                  </td>
                  <td className="text-xs">
                    {row.jobs.length || row.elsewhere ? (
                      [
                        ...row.jobs.map(
                          j => `${jobLabel(j.projectId)} (${j.hours})`
                        ),
                        ...(row.elsewhere
                          ? [`Other jobs (${row.elsewhere})`]
                          : []),
                      ].join(", ")
                    ) : (
                      <span className="text-muted-foreground">
                        No hours this week
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              <tr
                data-total
                className="border-t-2 border-[var(--ks-rule)] bg-[var(--ks-surface)]"
              >
                <td className="font-semibold">
                  Total, {shown.length}{" "}
                  {shown.length === 1 ? "person" : "people"}
                </td>
                {totals.days.map((day, i) => (
                  <DayCell key={data.days[i]} day={day} strong />
                ))}
                <td className="num text-right font-semibold">
                  {totals.regular || "–"}
                </td>
                <td className="num text-right font-semibold">
                  {totals.overtime || "–"}
                </td>
                <td className="num text-right font-semibold" data-week-total>
                  {totals.total || "–"}
                </td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Week of {fmtDate(data.days[0])} to {fmtDate(data.days[6])}. Counts hours
        from crew hours, daily reports, personal timesheets and the API. "Other
        jobs" are hours on jobs you do not manage: they count in the day and
        week totals, without the job named. With a job picked, only that job's
        hours are counted, and the exports carry the same. Hours are typed on
        the Enter hours tab.
      </p>
    </div>
  );
}
