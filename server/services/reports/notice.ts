/** Calendar dates are wall dates, not UTC instants; notice events are actual UTC instants. */
export function civilDateTime(
  date: Date,
  timezone = "America/Phoenix"
): string | null {
  if (!Number.isFinite(date.getTime())) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter(p => p.type !== "literal")
      .map(p => [p.type, p.value])
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/** Compare on the organization's wall clock. Missing/invalid evidence is unavailable, never compliant. */
export function noticeCompliance(
  notice: Date | null | undefined,
  eventDay: unknown,
  eventTime: unknown,
  hours: number,
  timezone = "America/Phoenix"
): boolean | null {
  if (
    !notice ||
    typeof eventDay !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(eventDay) ||
    !Number.isFinite(hours) ||
    hours < 0
  )
    return null;
  const time = eventTime == null || eventTime === "" ? "00:00" : eventTime;
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return null;
  const start = Date.parse(`${eventDay}T${time}:00Z`);
  if (
    !Number.isFinite(start) ||
    new Date(start).toISOString().slice(0, 10) !== eventDay
  )
    return null;
  const wall = civilDateTime(notice, timezone);
  if (!wall) return null;
  const elapsed = Date.parse(`${wall}Z`) - start;
  return elapsed >= 0 && elapsed <= hours * 3600000;
}
