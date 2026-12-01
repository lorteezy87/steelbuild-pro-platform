import type mysql from "mysql2/promise";
import { EXAMPLE_JOB_CODE } from "../../shared/exampleJob";

/**
 * How much one company uses the product, read from its own database. Read-only.
 *
 * This is the evidence behind "weekly active use on real jobs": people who did something, daily
 * reports turned in, and hours entered, week by week. It reports what the records show and makes no
 * claim about revenue; paying status comes from the control database and Stripe.
 */
export type UsageWeek = {
  /** Monday of the week, YYYY-MM-DD. */
  weekStart: string;
  /** People with at least one recorded action that week. */
  activePeople: number;
  /** Daily reports dated that week that were turned in (not drafts). */
  dailyReports: number;
  /** Jobs with at least one such report. */
  jobsReporting: number;
  /** Hours entered for work dates in that week, from any source. */
  hours: number;
};
export type CompanyUsage = {
  /** Accounts that are switched on. */
  people: number;
  /** Of those, how many have ever signed in. */
  signedInEver: number;
  signedIn7: number;
  signedIn30: number;
  activeJobs: number;
  /** Date of the first and the latest recorded action, or null when there is none. */
  firstAction: string | null;
  lastAction: string | null;
  /** Oldest first; the last entry is the week containing `today`, so it is usually part of a week. */
  weeks: UsageWeek[];
  /** Full weeks, counting back from last week, that each had an active person and a daily report. */
  weeksInARow: number;
};

type Rows = mysql.RowDataPacket[];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
/** Monday on or before the day. */
export const mondayOf = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return addDays(day, -((d.getUTCDay() + 6) % 7));
};
const num = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;

export const USAGE_WEEKS = 8;

/**
 * @param today the company's current day, YYYY-MM-DD. Weeks run Monday to Sunday.
 */
export async function companyUsage(
  db: Pick<mysql.Connection, "query">,
  today: string,
  weekCount = USAGE_WEEKS
): Promise<CompanyUsage> {
  const thisWeek = mondayOf(today);
  const first = addDays(thisWeek, -7 * (weekCount - 1));
  const end = addDays(thisWeek, 7);

  const [[people]] = await db.query<Rows>(
    `SELECT COUNT(*) AS people,
            SUM(openId NOT LIKE 'local:%') AS everIn,
            SUM(openId NOT LIKE 'local:%' AND lastSignedIn >= ? - INTERVAL 7 DAY) AS in7,
            SUM(openId NOT LIKE 'local:%' AND lastSignedIn >= ? - INTERVAL 30 DAY) AS in30
       FROM users WHERE isActive = 1`,
    [end, end]
  );
  const [[jobs]] = await db.query<Rows>(
    // The removable example job (services/exampleJob.ts) is not the company's work.
    "SELECT COUNT(*) AS n FROM projects WHERE state = 'active' AND (code IS NULL OR code <> ?)",
    [EXAMPLE_JOB_CODE]
  );
  const [[span]] = await db.query<Rows>(
    "SELECT DATE(MIN(createdAt)) AS firstAt, DATE(MAX(createdAt)) AS lastAt FROM activities WHERE userId IS NOT NULL"
  );
  // Week number counted from the first Monday, so the three queries line up without date maths in SQL dialect.
  const [acted] = await db.query<Rows>(
    `SELECT FLOOR(DATEDIFF(DATE(createdAt), ?) / 7) AS w, COUNT(DISTINCT userId) AS n
       FROM activities
      WHERE userId IS NOT NULL AND createdAt >= ? AND createdAt < ?
      GROUP BY w`,
    [first, first, end]
  );
  const [reports] = await db.query<Rows>(
    `SELECT FLOOR(DATEDIFF(reportDate, ?) / 7) AS w, COUNT(*) AS n, COUNT(DISTINCT projectId) AS jobs
       FROM daily_reports
      WHERE status <> 'draft' AND reportDate >= ? AND reportDate < ?
      GROUP BY w`,
    [first, first, end]
  );
  const [hours] = await db.query<Rows>(
    `SELECT FLOOR(DATEDIFF(entryDate, ?) / 7) AS w, SUM(hours) AS h
       FROM time_entries
      WHERE entryDate >= ? AND entryDate < ?
      GROUP BY w`,
    [first, first, end]
  );
  const by = (rows: Rows) => new Map(rows.map(r => [Number(r.w), r]));
  const a = by(acted);
  const r = by(reports);
  const h = by(hours);
  const weeks: UsageWeek[] = Array.from({ length: weekCount }, (_, i) => ({
    weekStart: addDays(first, i * 7),
    activePeople: num(a.get(i)?.n),
    dailyReports: num(r.get(i)?.n),
    jobsReporting: num(r.get(i)?.jobs),
    hours: num(h.get(i)?.h),
  }));
  // Count back from last week: the current week is still in progress and is not held against anyone.
  let weeksInARow = 0;
  for (let i = weeks.length - 2; i >= 0; i--) {
    if (!weeks[i].activePeople || !weeks[i].dailyReports) break;
    weeksInARow++;
  }
  const dayOf = (value: unknown) =>
    value == null
      ? null
      : value instanceof Date
        ? iso(value)
        : String(value).slice(0, 10);
  return {
    people: num(people.people),
    signedInEver: num(people.everIn),
    signedIn7: num(people.in7),
    signedIn30: num(people.in30),
    activeJobs: num(jobs.n),
    firstAction: dayOf(span.firstAt),
    lastAction: dayOf(span.lastAt),
    weeks,
    weeksInARow,
  };
}
