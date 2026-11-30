/**
 * Crew hours: the arithmetic behind the screen where a manager enters a week of hours for the crew.
 * Pure, shared by the server and the screen.
 *
 * A line is one worker on one job for one week: regular and overtime hours for each of the 7 days.
 * Behind it, each non-zero number is one time entry (worker, job, day, time code).
 */
export type CrewKind = "st" | "ot";
export type CrewLine = {
  userId: number;
  projectId: number;
  /** Regular hours, one per day of the week. */
  st: number[];
  /** Overtime hours, one per day of the week. */
  ot: number[];
};
/** One stored time entry, as far as this arithmetic cares. */
export type CrewEntry = {
  id: number;
  userId: number;
  projectId: number;
  entryDate: string;
  timeCodeId: number | null;
  hours: number;
};
export type CrewCell = Omit<CrewEntry, "id">;

export const MAX_DAY_HOURS = 24;
export const round2 = (value: number) => Math.round(value * 100) / 100;

export const cellKey = (c: {
  userId: number;
  projectId: number;
  entryDate: string;
  timeCodeId: number | null;
}) => `${c.userId}:${c.projectId}:${c.entryDate}:${c.timeCodeId ?? ""}`;

/** The entries a set of lines asks for. Zero hours means no entry. */
export function linesToCells(
  lines: CrewLine[],
  days: string[],
  codes: { regularId: number | null; overtimeId: number | null }
): CrewCell[] {
  const cells: CrewCell[] = [];
  for (const line of lines)
    for (let i = 0; i < days.length; i++) {
      const st = round2(line.st[i] ?? 0);
      const ot = round2(line.ot[i] ?? 0);
      if (st > 0)
        cells.push({
          userId: line.userId,
          projectId: line.projectId,
          entryDate: days[i],
          timeCodeId: codes.regularId,
          hours: st,
        });
      if (ot > 0)
        cells.push({
          userId: line.userId,
          projectId: line.projectId,
          entryDate: days[i],
          timeCodeId: codes.overtimeId,
          hours: ot,
        });
    }
  return cells;
}

/** Stored entries turned back into lines, one per worker per job. */
export function entriesToLines(
  entries: CrewEntry[],
  days: string[],
  codes: { regularId: number | null; overtimeId: number | null }
): CrewLine[] {
  const lines = new Map<string, CrewLine>();
  for (const e of entries) {
    const i = days.indexOf(e.entryDate);
    if (i < 0) continue;
    const key = `${e.userId}:${e.projectId}`;
    if (!lines.has(key))
      lines.set(key, {
        userId: e.userId,
        projectId: e.projectId,
        st: days.map(() => 0),
        ot: days.map(() => 0),
      });
    const line = lines.get(key)!;
    // Anything that is not the overtime code is shown as regular time.
    if (codes.overtimeId !== null && e.timeCodeId === codes.overtimeId)
      line.ot[i] = round2(line.ot[i] + e.hours);
    else line.st[i] = round2(line.st[i] + e.hours);
  }
  return Array.from(lines.values());
}

export type CrewDiff = {
  create: CrewCell[];
  update: { entry: CrewEntry; hours: number }[];
  remove: CrewEntry[];
};

/** What has to change in storage for `existing` to become `desired`. Unchanged cells are left alone. */
export function diffCrew(existing: CrewEntry[], desired: CrewCell[]): CrewDiff {
  const wanted = new Map<string, CrewCell>();
  for (const cell of desired) {
    const key = cellKey(cell);
    const seen = wanted.get(key);
    wanted.set(
      key,
      seen ? { ...seen, hours: round2(seen.hours + cell.hours) } : cell
    );
  }
  const diff: CrewDiff = { create: [], update: [], remove: [] };
  const kept = new Set<string>();
  for (const entry of existing) {
    const key = cellKey(entry);
    const cell = wanted.get(key);
    // Two stored entries for one cell should not happen; if they do, the first carries the hours.
    if (!cell || kept.has(key)) {
      diff.remove.push(entry);
      continue;
    }
    kept.add(key);
    if (round2(entry.hours) !== cell.hours)
      diff.update.push({ entry, hours: cell.hours });
  }
  wanted.forEach((cell, key) => {
    if (!kept.has(key)) diff.create.push(cell);
  });
  return diff;
}

/**
 * A short code for the state of a set of entries. The screen sends back the one it loaded; if the
 * server's differs, someone else saved in between and nothing is overwritten.
 */
export function crewFingerprint(
  entries: { id: number; hours: number; timeCodeId: number | null }[]
) {
  let hash = 2166136261;
  const text = entries
    .map(e => `${e.id}:${round2(e.hours)}:${e.timeCodeId ?? ""}`)
    .sort()
    .join("|");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${entries.length}-${(hash >>> 0).toString(36)}`;
}

/** Total hours per worker per day: `${userId}:${day}` -> hours. */
export function hoursByWorkerDay(
  cells: { userId: number; entryDate: string; hours: number }[]
) {
  const totals = new Map<string, number>();
  for (const c of cells) {
    const key = `${c.userId}:${c.entryDate}`;
    totals.set(key, round2((totals.get(key) ?? 0) + c.hours));
  }
  return totals;
}

/** What a typed hours value means: 0–24 in quarter hours, or undefined when it is not that. */
export function parseHours(text: string): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  if (!/^\d{1,2}(\.\d{1,2})?$|^\.\d{1,2}$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  if (value > MAX_DAY_HOURS) return undefined;
  // Quarter hours only: payroll is kept to the quarter.
  return Math.round(value * 4) === value * 4 ? value : undefined;
}
