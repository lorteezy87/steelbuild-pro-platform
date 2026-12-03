import type { RosterEntry, RosterRow } from "./crewRoster";

/**
 * The week's crew hours laid out for payroll in Excel: what a PM sends out to be checked before payroll
 * is submitted. Three sheets from the same entries, so they always agree:
 *  - Payroll summary: one row per person, hours by day, regular, overtime and week total.
 *  - By job: one row per person and job, for job costing.
 *  - Detail: one row per person, day, job and pay type, for tracing any number back.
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

  const summaryRows = input.rows
    .filter(r => r.total > 0)
    .map(r => [
      r.worker.name,
      r.worker.role ?? "",
      ...r.days.map(d => blank(d.total)),
      round(r.regular),
      round(r.overtime),
      round(r.elsewhere),
      round(r.total),
    ]);
  const sum = (rows: PayrollCell[][], col: number) =>
    round(
      rows.reduce(
        (n, r) => n + (typeof r[col] === "number" ? (r[col] as number) : 0),
        0
      )
    );
  const summary: PayrollSheet = {
    name: "Payroll summary",
    heading: heading("Weekly crew hours for payroll"),
    header: [
      "Worker",
      "Job role",
      ...days.map(dayLabel),
      "Regular",
      "Overtime",
      "Other jobs",
      "Week total",
    ],
    rows: summaryRows,
    total: summaryRows.length
      ? [
          "Total",
          "",
          ...summaryRows[0].slice(2).map((_, i) => sum(summaryRows, i + 2)),
        ]
      : null,
    widths: [26, 24, ...days.map(() => 10), 10, 10, 11, 11],
  };

  // Per person and job.
  const perJob = new Map<
    string,
    { userId: number; projectId: number; regular: number; overtime: number }
  >();
  const detail: PayrollCell[][] = [];
  for (const e of input.entries) {
    const worker = people.get(e.userId);
    if (!worker || !days.includes(e.entryDate) || !e.hours) continue;
    const isOt = input.overtimeId !== null && e.timeCodeId === input.overtimeId;
    const key = `${e.userId}:${e.projectId}`;
    const line = perJob.get(key) ?? {
      userId: e.userId,
      projectId: e.projectId,
      regular: 0,
      overtime: 0,
    };
    if (isOt) line.overtime += e.hours;
    else line.regular += e.hours;
    perJob.set(key, line);
    const j = job(e.projectId);
    detail.push([
      e.entryDate,
      worker.name,
      worker.role ?? "",
      j?.code ?? "",
      j?.name ?? `Job ${e.projectId}`,
      isOt ? "Overtime" : "Regular",
      round(e.hours),
    ]);
  }
  const name = (id: number) => people.get(id)?.name ?? "";
  const byJobRows = [...perJob.values()]
    .sort(
      (a, b) =>
        name(a.userId).localeCompare(name(b.userId)) ||
        (job(a.projectId)?.code ?? "").localeCompare(
          job(b.projectId)?.code ?? ""
        )
    )
    .map(l => [
      name(l.userId),
      people.get(l.userId)?.role ?? "",
      job(l.projectId)?.code ?? "",
      job(l.projectId)?.name ?? `Job ${l.projectId}`,
      round(l.regular),
      round(l.overtime),
      round(l.regular + l.overtime),
    ]);
  const byJob: PayrollSheet = {
    name: "By job",
    heading: heading("Crew hours by job"),
    header: [
      "Worker",
      "Job role",
      "Job no.",
      "Job",
      "Regular",
      "Overtime",
      "Total",
    ],
    rows: byJobRows,
    total: byJobRows.length
      ? [
          "Total",
          "",
          "",
          "",
          sum(byJobRows, 4),
          sum(byJobRows, 5),
          sum(byJobRows, 6),
        ]
      : null,
    widths: [26, 24, 12, 34, 10, 10, 10],
  };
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
      "Pay type",
      "Hours",
    ],
    rows: detail,
    total: detail.length ? ["Total", "", "", "", "", "", sum(detail, 6)] : null,
    widths: [12, 26, 24, 12, 34, 11, 9],
  };
  return [summary, byJob, detailSheet];
}
