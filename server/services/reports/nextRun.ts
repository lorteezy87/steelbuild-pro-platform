export type ScheduleTiming = {
  frequency: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  hour: number;
};
type Local = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};
function parts(date: Date, format: Intl.DateTimeFormat): Local {
  const p = Object.fromEntries(
    format
      .formatToParts(date)
      .filter(p => p.type !== "literal")
      .map(p => [p.type, Number(p.value)])
  );
  return {
    year: p.year,
    month: p.month,
    day: p.day,
    hour: p.hour,
    minute: p.minute,
  };
}
const localStamp = (p: Local) =>
  Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
/** Ambiguous wall times use the first occurrence; nonexistent times roll forward through the gap. */
function wallTime(target: Local, format: Intl.DateTimeFormat): Date {
  const wall = localStamp(target);
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const t = wall + delta * 3600000;
    offsets.add(localStamp(parts(new Date(t), format)) - t);
  }
  const exact = [...offsets]
    .map(o => wall - o)
    .filter(t => localStamp(parts(new Date(t), format)) === wall)
    .sort((a, b) => a - b);
  if (exact.length) return new Date(exact[0]);
  // A DST spring gap: choose the earliest later wall minute on the same day.
  let best: { t: number; local: number } | undefined;
  for (const offset of offsets)
    for (let minute = -180; minute <= 180; minute++) {
      const t = wall - offset + minute * 60000;
      const p = parts(new Date(t), format);
      if (
        p.year !== target.year ||
        p.month !== target.month ||
        p.day !== target.day
      )
        continue;
      const local = localStamp(p);
      if (local < wall) continue;
      if (!best || local < best.local || (local === best.local && t < best.t))
        best = { t, local };
    }
  if (!best) throw new Error("Cannot resolve scheduled local time");
  return new Date(best.t);
}
/** Strictly after `after`; ISO weekday 1–7; months restricted to days 1–28. */
export function nextRun(
  timing: ScheduleTiming,
  after: Date,
  timezone = "America/Phoenix"
): Date {
  if (
    !Number.isInteger(timing.hour) ||
    timing.hour < 0 ||
    timing.hour > 23 ||
    !Number.isFinite(after.getTime())
  )
    throw new Error("Invalid schedule time");
  if (timing.frequency !== "weekly" && timing.frequency !== "monthly")
    throw new Error("Invalid frequency");
  if (
    timing.frequency === "weekly" &&
    (!Number.isInteger(timing.dayOfWeek) ||
      timing.dayOfWeek! < 1 ||
      timing.dayOfWeek! > 7)
  )
    throw new Error("Invalid ISO weekday");
  if (
    timing.frequency === "monthly" &&
    (!Number.isInteger(timing.dayOfMonth) ||
      timing.dayOfMonth! < 1 ||
      timing.dayOfMonth! > 28)
  )
    throw new Error("Invalid month day");
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const start = parts(after, format);
  const midnight = Date.UTC(start.year, start.month - 1, start.day);
  for (let i = 0; i <= 62; i++) {
    const d = new Date(midnight + i * 86400000);
    const isoDay = d.getUTCDay() || 7;
    if (
      timing.frequency === "weekly"
        ? isoDay !== timing.dayOfWeek
        : d.getUTCDate() !== timing.dayOfMonth
    )
      continue;
    const candidate = wallTime(
      {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: timing.hour,
        minute: 0,
      },
      format
    );
    if (candidate.getTime() > after.getTime()) return candidate;
  }
  throw new Error("No next run found");
}
