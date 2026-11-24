import { addDays, displayWeekStart, fmtDate, parseDay } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useRefData } from "@/lib/ref";
/** Display calendar, not a timesheet request. Plain dates stay in the organization's date space. */
export function CalendarPreview() {
  const { prefs } = usePrefs();
  const { today } = useRefData();
  const first = today.slice(0, 7) + "-01";
  const end = new Date(parseDay(first));
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const count = end.getUTCDate(),
    start = displayWeekStart(first);
  const slots =
    Math.ceil(
      (count +
        (parseDay(first).getTime() - parseDay(start).getTime()) / 86400000) /
        7
    ) * 7;
  const headings =
    prefs.formats.weekStart === "sun"
      ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
      : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  return (
    <div className="max-w-sm rounded border border-[var(--ks-rule)] p-3">
      <h3 className="mb-2 text-sm font-medium">
        Calendar preview · {fmtDate(first, { year: true })}
      </h3>
      <div
        className="grid grid-cols-7 gap-1 text-center text-xs"
        aria-label="Display-only monthly calendar"
      >
        {headings.map(day => (
          <div key={day} className="py-1 font-semibold text-muted-foreground">
            {day}
          </div>
        ))}
        {Array.from({ length: slots }, (_, i) => {
          const day = addDays(start, i),
            outside = day.slice(0, 7) !== first.slice(0, 7);
          return (
            <div
              key={day}
              className={`num rounded py-1 ${day === today ? "bg-[var(--ks-accent-soft)] font-semibold text-[var(--ks-accent-ink)]" : ""} ${outside ? "text-muted-foreground" : ""}`}
              aria-label={fmtDate(day)}
            >
              {Number(day.slice(-2))}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Display weeks only. Timesheet and payroll weeks remain Monday-based.
      </p>
    </div>
  );
}
