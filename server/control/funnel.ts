import type mysql from "mysql2/promise";
import { EXAMPLE_JOB_CODE } from "../../shared/exampleJob";
import { FIELD_ACCESS_TYPES } from "../../shared/plans";

/**
 * How far each company has got from signing up to paying, read from its own records. Read-only.
 *
 * `usage` (usage.ts) answers "is this company still using it"; this answers "where did this company
 * stop". Each step is the date of the first record that proves it, so nothing here depends on a
 * tracking script or an outside analytics service: no visitor data leaves the server.
 */
export const FUNNEL_STEPS = [
  "signedIn",
  "firstJob",
  "secondPerson",
  "firstDailyReport",
  "firstApprovedReport",
  "firstPayApp",
  "paying",
] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const FUNNEL_LABELS: Record<FunnelStep, string> = {
  signedIn: "Administrator signed in",
  firstJob: "First real job created",
  secondPerson: "Second person signed in",
  firstDailyReport: "First daily report turned in",
  firstApprovedReport: "First daily report approved",
  firstPayApp: "First pay application",
  paying: "Paying subscription",
};

/** Date (YYYY-MM-DD) each step was first reached, or null. `paying` has no date in the company's records. */
export type FunnelDates = Record<Exclude<FunnelStep, "paying">, string | null>;

export type CompanyFunnel = {
  dates: FunnelDates;
  /** People signed in during the last 7 days, split by the allowance they count against. */
  active7: { office: number; field: number };
};

type Rows = mysql.RowDataPacket[];
const dayOf = (value: unknown): string | null =>
  value == null
    ? null
    : value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);

/** People who signed in through the provider. Rows an administrator typed in keep a `local:` id until then. */
const SIGNED_IN = "openId NOT LIKE 'local:%'";

export async function companyFunnel(
  db: Pick<mysql.Connection, "query">,
  today: string
): Promise<CompanyFunnel> {
  const [people] = await db.query<Rows>(
    `SELECT createdAt FROM users WHERE ${SIGNED_IN} ORDER BY createdAt, id LIMIT 2`
  );
  const [[job]] = await db.query<Rows>(
    "SELECT MIN(createdAt) AS at FROM projects WHERE code IS NULL OR code <> ?",
    [EXAMPLE_JOB_CODE]
  );
  const [[reports]] = await db.query<Rows>(
    `SELECT MIN(CASE WHEN status <> 'draft' THEN createdAt END) AS turnedIn,
            MIN(approvedAt) AS approved
       FROM daily_reports`
  );
  const [[payApp]] = await db.query<Rows>(
    "SELECT MIN(createdAt) AS at FROM pay_apps"
  );
  const field = [...FIELD_ACCESS_TYPES];
  const [[active]] = await db.query<Rows>(
    `SELECT SUM(role <> 'admin' AND accessType IN (?)) AS field,
            SUM(role = 'admin' OR accessType NOT IN (?)) AS office
       FROM users
      WHERE isActive = 1 AND accessType <> 'passive' AND ${SIGNED_IN}
        AND lastSignedIn >= ? - INTERVAL 7 DAY`,
    [field, field, `${today} 23:59:59`]
  );
  return {
    dates: {
      signedIn: dayOf(people[0]?.createdAt),
      firstJob: dayOf(job?.at),
      secondPerson: dayOf(people[1]?.createdAt),
      firstDailyReport: dayOf(reports?.turnedIn),
      firstApprovedReport: dayOf(reports?.approved),
      firstPayApp: dayOf(payApp?.at),
    },
    active7: {
      office: Number(active?.office ?? 0),
      field: Number(active?.field ?? 0),
    },
  };
}

/** Whole days from one YYYY-MM-DD to another. */
export const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000
  );

export type FunnelRow = {
  company: string;
  signedUp: string;
  /** The furthest step reached, by the order of FUNNEL_STEPS; null when nobody has signed in. */
  reached: FunnelStep | null;
  /** The first step in order that has not happened: where to call them about. */
  stuckAt: FunnelStep | null;
  /** Days from signup to the first daily report turned in: the product's time to first value. */
  daysToFirstReport: number | null;
  /** Days since the furthest step was reached, or since signup when none was. */
  daysSinceProgress: number;
};

const PAID = new Set(["active", "past_due"]);

/**
 * One line per company. Steps are judged independently (a company can raise a pay application
 * before a second person signs in), so `reached` is the last step done and `stuckAt` the first not done.
 */
export function funnelRow(
  company: {
    id: string;
    createdAt: string;
    plan: string;
    subscriptionStatus: string;
  },
  dates: FunnelDates,
  today: string
): FunnelRow {
  const paying =
    !["trial", "internal"].includes(company.plan) &&
    PAID.has(company.subscriptionStatus);
  const done = (step: FunnelStep) =>
    step === "paying" ? paying : dates[step] !== null;
  const reached = [...FUNNEL_STEPS].reverse().find(done) ?? null;
  const stuckAt = FUNNEL_STEPS.find(step => !done(step)) ?? null;
  const reachedOn = reached && reached !== "paying" ? dates[reached] : null;
  return {
    company: company.id,
    signedUp: company.createdAt,
    reached,
    stuckAt,
    daysToFirstReport: dates.firstDailyReport
      ? Math.max(0, daysBetween(company.createdAt, dates.firstDailyReport))
      : null,
    daysSinceProgress: Math.max(
      0,
      daysBetween(reachedOn ?? company.createdAt, today)
    ),
  };
}

/** How many companies have done each step, for the summary line under the table. */
export function funnelTotals(
  rows: { dates: FunnelDates; paying: boolean }[]
): Record<FunnelStep, number> {
  const totals = Object.fromEntries(
    FUNNEL_STEPS.map(step => [step, 0])
  ) as Record<FunnelStep, number>;
  for (const row of rows)
    for (const step of FUNNEL_STEPS)
      if (step === "paying" ? row.paying : row.dates[step] !== null)
        totals[step]++;
  return totals;
}

export type SignupCounts = Record<string, number>;

/** Signup attempts by outcome over the last `days` days, from the control database. */
export async function signupCounts(
  control: Pick<mysql.Pool, "query">,
  days: number
): Promise<SignupCounts> {
  const [rows] = await control.query<Rows>(
    "SELECT status, COUNT(*) AS n FROM signups WHERE createdAt >= NOW() - INTERVAL ? DAY GROUP BY status",
    [days]
  );
  return Object.fromEntries(rows.map(r => [String(r.status), Number(r.n)]));
}
