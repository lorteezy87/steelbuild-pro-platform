import type { RosterEntry, RosterRow } from "./crewRoster";

/**
 * The week's crew hours laid out for payroll in Excel: what a PM sends out to be checked before payroll
 * is submitted. Three sheets from the same entries, so they always agree:
 *  - Payroll summary: one row per person, hours by day, a column for each time code used, and week total.
 *  - By job: one row per person and job, a column for each time code, for job costing.
 *  - Detail: one row per person, day, job and time code, for tracing any number back.
 *
 * Every time code keeps its own column. Standby, T&M extra work, travel, yard time and any premium code a
 * company adds (double time) are paid differently from straight time; folding them into "Regular" would
 * make whoever runs payroll from this sheet pay them as straight time.
 */
export type PayrollCell = string | number | null;
export type PayrollSheet = {
  name: string;
  /** Lines above the table: title, company, week. */
  heading: string[];
  header: string[];
  rows: PayrollCell[][];
  total: PayrollCell[] | null;
  /** Column widths in characters. */
  widths: number[];
};

/** A time code as the company set it up. */
export type PayrollCode = { id: number; name: string; multiplier: number };

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const round = (n: number) => Math.round(n * 100) / 100;
const blank = (n: number) => (n ? round(n) : null);

export function buildPayrollWorkbook(input: {
  company: string;
  days: string[];
  /** Roster rows already filtered to the people to include. */
  rows: RosterRow[];
  entries: RosterEntry[];
  jobs: { id: number; code: string | null; name: string }[];
  /** Every time code, active or not: a week can hold hours on a code retired since. */
  codes: PayrollCode[];
  regularId: number | null;
  overtimeId: number | null;
  preparedBy: string;
  preparedOn: string;
}): PayrollSheet[] {
  const { days } = input;
  const heading = (title: string) => [
    title,
    input.company,
    `Week of ${days[0]} to ${days.at(-1)}`,
    `Prepared by ${input.preparedBy} on ${input.preparedOn}`,
  ];
  const people = new Map(input.rows.map(r => [r.worker.id, r.worker]));
  const job = (id: number) => input.jobs.find(j => j.id === id);
  const dayLabel = (day: string, i: number) => `${DOW[i % 7]} ${day.slice(5)}`;
  const entries = input.entries.filter(
    e => people.has(e.userId) && days.includes(e.entryDate) && e.hours
  );

  // One column per time code with hours this week. An entry with no code is straight time.
  const codeById = new Map(input.codes.map(c => [c.id, c]));
  const NONE = "none";
  // A code removed from the company since: its rate is unknown, so the hours are never paid as straight time.
  const UNKNOWN = "unknown";
  const columnOf = (e: RosterEntry) =>
    e.timeCodeId !== null
      ? codeById.has(e.timeCodeId)
        ? String(e.timeCodeId)
        : UNKNOWN
      : input.regularId !== null
        ? String(input.regularId)
        : NONE;
  const rank = (key: string) =>
    key === String(input.regularId) || key === NONE
      ? 0
      : key === String(input.overtimeId)
        ? 1
        : key === UNKNOWN
          ? 3
          : 2;
  const labelOf = (key: string) => {
    if (key === UNKNOWN) return "Unknown code (check rate)";
    const code = key === NONE ? null : codeById.get(Number(key));
    if (!code) return "Regular";
    return code.multiplier !== 1
      ? `${code.name} (${round(code.multiplier)}x)`
      : code.name;
  };
  const columns = [...new Set(entries.map(columnOf))].sort(
    (a, b) => rank(a) - rank(b) || labelOf(a).localeCompare(labelOf(b))
  );
  if (!columns.length)
    columns.push(input.regularId !== null ? String(input.regularId) : NONE);
  const codeHeaders = columns.map(labelOf);
  const byCode = (list: RosterEntry[]) =>
    columns.map(key =>
      round(
        list.filter(e => columnOf(e) === key).reduce((n, e) => n + e.hours, 0)
      )
    );

  const summaryRows = input.rows
    .filter(r => r.total > 0)
    .map(r => {
      const mine = entries.filter(e => e.userId === r.worker.id);
      return [
        r.worker.name,
        r.worker.role ?? "",
        ...r.days.map(d => blank(d.total)),
        ...byCode(mine),
        round(r.elsewhere),
        round(r.total),
      ];
    });
  const sum = (rows: PayrollCell[][], col: number) =>
    round(
      rows.reduce(
        (n, r) => n + (typeof r[col] === "number" ? (r[col] as number) : 0),
        0
      )
    );
  const totalsFrom = (rows: PayrollCell[][], first: number, width: number) =>
    rows.length
      ? Array.from({ length: width }, (_, i) =>
          i < first ? (i === 0 ? "Total" : "") : sum(rows, i)
        )
      : null;
  const summaryHeader = [
    "Worker",
    "Job role",
    ...days.map(dayLabel),
    ...codeHeaders,
    "Other jobs",
    "Week total",
  ];
  const summary: PayrollSheet = {
    name: "Payroll summary",
    heading: heading("Weekly crew hours for payroll"),
    header: summaryHeader,
    rows: summaryRows,
    total: totalsFrom(summaryRows, 2, summaryHeader.length),
    widths: [
      26,
      24,
      ...days.map(() => 10),
      ...codeHeaders.map(h => Math.max(10, Math.min(22, h.length + 2))),
      11,
      11,
    ],
  };

  // Per person and job.
  const pairs = new Map<string, { userId: number; projectId: number }>();
  for (const e of entries)
    pairs.set(`${e.userId}:${e.projectId}`, {
      userId: e.userId,
      projectId: e.projectId,
    });
  const name = (id: number) => people.get(id)?.name ?? "";
  const byJobRows = [...pairs.values()]
    .sort(
      (a, b) =>
        name(a.userId).localeCompare(name(b.userId)) ||
        (job(a.projectId)?.code ?? "").localeCompare(
          job(b.projectId)?.code ?? ""
        )
    )
    .map(l => {
      const split = byCode(
        entries.filter(
          e => e.userId === l.userId && e.projectId === l.projectId
        )
      );
      return [
        name(l.userId),
        people.get(l.userId)?.role ?? "",
        job(l.projectId)?.code ?? "",
        job(l.projectId)?.name ?? `Job ${l.projectId}`,
        ...split,
        round(split.reduce((n, h) => n + h, 0)),
      ];
    });
  const byJobHeader = [
    "Worker",
    "Job role",
    "Job no.",
    "Job",
    ...codeHeaders,
    "Total",
  ];
  const byJob: PayrollSheet = {
    name: "By job",
    heading: heading("Crew hours by job"),
    header: byJobHeader,
    rows: byJobRows,
    total: totalsFrom(byJobRows, 4, byJobHeader.length),
    widths: [
      26,
      24,
      12,
      34,
      ...codeHeaders.map(h => Math.max(10, Math.min(22, h.length + 2))),
      10,
    ],
  };

  const detail: PayrollCell[][] = entries.map(e => {
    const worker = people.get(e.userId)!;
    const j = job(e.projectId);
    return [
      e.entryDate,
      worker.name,
      worker.role ?? "",
      j?.code ?? "",
      j?.name ?? `Job ${e.projectId}`,
      labelOf(columnOf(e)),
      round(e.hours),
    ];
  });
  detail.sort(
    (a, b) =>
      String(a[1]).localeCompare(String(b[1])) ||
      String(a[0]).localeCompare(String(b[0])) ||
      String(a[3]).localeCompare(String(b[3]))
  );
  const detailSheet: PayrollSheet = {
    name: "Detail",
    heading: heading("Crew hours detail"),
    header: [
      "Date",
      "Worker",
      "Job role",
      "Job no.",
      "Job",
      "Time code",
      "Hours",
    ],
    rows: detail,
    total: detail.length ? ["Total", "", "", "", "", "", sum(detail, 6)] : null,
    widths: [12, 26, 24, 12, 34, 22, 9],
  };
  return [summary, byJob, detailSheet];
}
