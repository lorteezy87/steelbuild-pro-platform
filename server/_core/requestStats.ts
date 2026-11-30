/**
 * Request counts, failures and response times per company, kept in five-minute windows.
 *
 * Each app process counts in memory and adds its numbers to the control database about once a
 * minute, so several processes land in the same rows and one command shows the whole service.
 * Nothing about a request is kept beyond the company, whether it failed and how long it took.
 */
export const WINDOW_MS = 5 * 60_000;
/** Upper edges of the response-time bands in milliseconds; the last band is everything slower. */
export const BANDS = [50, 100, 250, 500, 1000, 2500, 5000] as const;
export const BAND_COUNT = BANDS.length + 1;

export type StatRow = {
  windowStart: number;
  company: string;
  requests: number;
  /** 5xx answers: the service's own failures. */
  errors: number;
  /** 4xx answers: refused, missing or invalid requests. */
  refused: number;
  msTotal: number;
  bands: number[];
};

export function bandOf(ms: number): number {
  const index = BANDS.findIndex(edge => ms <= edge);
  return index < 0 ? BANDS.length : index;
}

const pending = new Map<string, StatRow>();

/** Counts one finished request. A client that hung up (499) is counted as a request, not a failure. */
export function recordRequest(
  company: string | undefined,
  status: number,
  ms: number,
  now = Date.now()
) {
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const name = company || "(platform)";
  const key = `${windowStart}:${name}`;
  let row = pending.get(key);
  if (!row) {
    // A flush that keeps failing must not grow without bound: drop the oldest window first.
    if (pending.size >= 5000) {
      const oldest = pending.keys().next().value;
      if (oldest !== undefined) pending.delete(oldest);
    }
    row = {
      windowStart,
      company: name,
      requests: 0,
      errors: 0,
      refused: 0,
      msTotal: 0,
      bands: new Array(BAND_COUNT).fill(0),
    };
    pending.set(key, row);
  }
  row.requests++;
  if (status >= 500) row.errors++;
  else if (status >= 400 && status !== 499) row.refused++;
  row.msTotal += Math.max(0, Math.round(ms));
  row.bands[bandOf(ms)]++;
}

/** Hands over everything counted so far and starts again from zero. */
export function drainRequestStats(): StatRow[] {
  const rows = Array.from(pending.values());
  pending.clear();
  return rows;
}

/** Puts rows back after a failed save so the next attempt includes them. */
export function restoreRequestStats(rows: StatRow[]) {
  for (const row of rows) {
    const key = `${row.windowStart}:${row.company}`;
    const current = pending.get(key);
    if (!current) {
      pending.set(key, { ...row, bands: [...row.bands] });
      continue;
    }
    current.requests += row.requests;
    current.errors += row.errors;
    current.refused += row.refused;
    current.msTotal += row.msTotal;
    row.bands.forEach((n, i) => (current.bands[i] += n));
  }
}

/**
 * The response time that `fraction` of requests came in under, read from the bands. It is the band's
 * upper edge, so "p95 500" means 95% took 500 ms or less; the open last band reports its lower edge with a +.
 */
export function percentile(bands: number[], fraction: number): string {
  const total = bands.reduce((a, b) => a + b, 0);
  if (!total) return "-";
  const target = Math.ceil(total * fraction);
  let seen = 0;
  for (let i = 0; i < bands.length; i++) {
    seen += bands[i];
    if (seen >= target)
      return i < BANDS.length
        ? String(BANDS[i])
        : `${BANDS[BANDS.length - 1]}+`;
  }
  return `${BANDS[BANDS.length - 1]}+`;
}

export type TrafficLine = {
  company: string;
  requests: number;
  errors: number;
  "error %": string;
  refused: number;
  "avg ms": number | "-";
  "p50 ms": string;
  "p95 ms": string;
  "worst 5 min": string;
};

/** One line per company plus a total, for the hours asked for. */
export function summarizeTraffic(rows: StatRow[]): TrafficLine[] {
  const groups = new Map<string, StatRow[]>();
  for (const row of rows)
    groups.set(row.company, [...(groups.get(row.company) ?? []), row]);
  const line = (company: string, list: StatRow[]): TrafficLine => {
    const requests = list.reduce((n, r) => n + r.requests, 0);
    const errors = list.reduce((n, r) => n + r.errors, 0);
    const bands = new Array(BAND_COUNT).fill(0);
    for (const r of list) r.bands.forEach((n, i) => (bands[i] += n));
    // The worst window is judged on failures first; a window needs a few requests to count.
    const byWindow = new Map<number, { requests: number; errors: number }>();
    for (const r of list) {
      const w = byWindow.get(r.windowStart) ?? { requests: 0, errors: 0 };
      w.requests += r.requests;
      w.errors += r.errors;
      byWindow.set(r.windowStart, w);
    }
    let worst: { at: number; requests: number; errors: number } | null = null;
    for (const [at, w] of byWindow) {
      if (!w.errors) continue;
      if (!worst || w.errors > worst.errors) worst = { at, ...w };
    }
    return {
      company,
      requests,
      errors,
      "error %": requests ? ((errors / requests) * 100).toFixed(2) : "-",
      refused: list.reduce((n, r) => n + r.refused, 0),
      "avg ms": requests
        ? Math.round(list.reduce((n, r) => n + r.msTotal, 0) / requests)
        : "-",
      "p50 ms": percentile(bands, 0.5),
      "p95 ms": percentile(bands, 0.95),
      "worst 5 min": worst
        ? `${new Date(worst.at).toISOString().slice(0, 16)}Z: ${worst.errors} of ${worst.requests} failed`
        : "none failed",
    };
  };
  const lines = Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([company, list]) => line(company, list));
  if (groups.size > 1) lines.push(line("ALL", rows));
  return lines;
}

/**
 * Saves the counts about once a minute and once more when the process stops. A failed save keeps the
 * counts for the next try and never disturbs a request.
 */
export function startRequestStatsFlush(
  save: (rows: StatRow[]) => Promise<void>,
  options: { everyMs?: number; log?: (line: string) => void } = {}
) {
  const log = options.log ?? (line => console.error(line));
  let failing = false;
  let running: Promise<void> | null = null;
  const flush = () => {
    if (running) return running;
    const rows = drainRequestStats();
    if (!rows.length) return Promise.resolve();
    running = save(rows)
      .then(() => {
        failing = false;
      })
      .catch(error => {
        restoreRequestStats(rows);
        // Say so once per outage, not once a minute.
        if (!failing)
          log(
            JSON.stringify({
              event: "request_stats_save_failed",
              message: error instanceof Error ? error.message : String(error),
            })
          );
        failing = true;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };
  const timer = setInterval(() => void flush(), options.everyMs ?? 60_000);
  timer.unref?.();
  return { flush, stop: () => clearInterval(timer) };
}
