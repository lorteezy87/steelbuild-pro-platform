/**
 * Manpower look-ahead arithmetic. Pure, shared by the server and the screen so the totals a planner
 * sees while typing are the same ones the server would give back.
 *
 * Each day starts with the people in the register who count as field manpower. People marked out
 * that day come off. What each job says it needs is drawn from what is left; a negative remainder is
 * a shortage.
 */
export const LOOKAHEAD_WEEKS = 3;
export const MAX_HEADCOUNT = 500;

export type ManpowerNeed = {
  projectId: number;
  day: string;
  headcount: number;
};
export type ManpowerOutDay = { userId: number; day: string };

export type ManpowerDay = {
  day: string;
  /** People in the pool. */
  pool: number;
  /** Of those, how many are marked out this day. */
  out: number;
  /** pool - out */
  available: number;
  /** Everything every job asks for this day. */
  required: number;
  /** available - required. Negative means short. */
  remaining: number;
  short: boolean;
};

export function addDay(day: string, count: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week holding `day`. */
export function mondayOf(day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDay(day, weekday === 0 ? -6 : 1 - weekday);
}

/** Every day of the look-ahead, Monday first, `weeks` weeks long. */
export function lookaheadDays(start: string, weeks = LOOKAHEAD_WEEKS) {
  const first = mondayOf(start);
  return Array.from({ length: weeks * 7 }, (_, i) => addDay(first, i));
}

export function manpowerByDay(input: {
  days: string[];
  /** Ids of the people who count as field manpower. */
  pool: number[];
  outs: ManpowerOutDay[];
  needs: ManpowerNeed[];
  /** Needs on jobs the viewer cannot see, already added up per day. */
  otherRequired?: Record<string, number>;
}): ManpowerDay[] {
  const pool = new Set(input.pool);
  const out = new Map<string, Set<number>>();
  for (const o of input.outs) {
    // Someone who is not in the pool was never counted, so marking them out takes nothing off.
    if (!pool.has(o.userId)) continue;
    if (!out.has(o.day)) out.set(o.day, new Set());
    out.get(o.day)!.add(o.userId);
  }
  const required = new Map<string, number>();
  for (const need of input.needs)
    required.set(need.day, (required.get(need.day) ?? 0) + need.headcount);
  return input.days.map(day => {
    const outCount = out.get(day)?.size ?? 0;
    const available = pool.size - outCount;
    const need = (required.get(day) ?? 0) + (input.otherRequired?.[day] ?? 0);
    const remaining = available - need;
    return {
      day,
      pool: pool.size,
      out: outCount,
      available,
      required: need,
      remaining,
      short: remaining < 0,
    };
  });
}

export type ManpowerWeek = {
  start: string;
  /** Days this week with a shortage. */
  shortDays: number;
  /** The largest shortage on any day this week, as a positive number; 0 when never short. */
  worstShort: number;
  worstDay: string | null;
  /** The most people asked for on any one day. */
  peakRequired: number;
};

/** One summary per week of the look-ahead. Days with nothing asked for never count as short. */
export function manpowerByWeek(days: ManpowerDay[]): ManpowerWeek[] {
  const weeks: ManpowerWeek[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const slice = days.slice(i, i + 7);
    let worstShort = 0;
    let worstDay: string | null = null;
    for (const d of slice)
      if (d.short && -d.remaining > worstShort) {
        worstShort = -d.remaining;
        worstDay = d.day;
      }
    weeks.push({
      start: slice[0].day,
      shortDays: slice.filter(d => d.short).length,
      worstShort,
      worstDay,
      peakRequired: Math.max(0, ...slice.map(d => d.required)),
    });
  }
  return weeks;
}

/** What a typed headcount means: a whole number 0–500, or null for "leave blank". */
export function parseHeadcount(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^\d{1,3}$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value > MAX_HEADCOUNT ? undefined : value;
}
