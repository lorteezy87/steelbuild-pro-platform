/**
 * What a job puts on a person's outside calendar: its deliveries and its schedule milestones, as
 * all-day entries. Shared so the screen can say what will be sent and the server sends exactly that.
 */
export type CalendarSource = {
  type: "delivery" | "milestone";
  id: number;
  /** YYYY-MM-DD. */
  day: string;
  title: string;
  notes: string;
};

export type DeliveryRow = {
  id: number;
  loadNumber: string;
  description: string | null;
  needDate: string | null;
  promisedDate: string | null;
  receivedDate: string | null;
  status: string;
};
export type MilestoneRow = {
  id: number;
  name: string;
  wbs: string | null;
  startDate: string | null;
  finishDate: string | null;
  percentComplete: number;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The entries for one job. A delivery sits on its promised date, or its need date when no date has
 * been promised; one already received is left off. A milestone sits on its date; one that is done is
 * left off. Anything without a date is left off: there is nowhere to put it.
 */
export function calendarEntries(
  job: { code: string | null; name: string },
  deliveries: DeliveryRow[],
  milestones: MilestoneRow[]
): CalendarSource[] {
  const tag = job.code?.trim() || job.name;
  const out: CalendarSource[] = [];
  for (const d of deliveries) {
    if (d.receivedDate || d.status === "received" || d.status === "cancelled")
      continue;
    const day = d.promisedDate ?? d.needDate;
    if (!day || !DAY.test(day)) continue;
    out.push({
      type: "delivery",
      id: d.id,
      day,
      title: `${tag}: Load ${d.loadNumber} delivery`,
      notes: [
        job.name,
        d.description ?? "",
        d.promisedDate
          ? `Promised ${d.promisedDate}`
          : "No promised date yet; shown on the need date",
        d.needDate ? `Needed on site ${d.needDate}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }
  for (const m of milestones) {
    if (m.percentComplete >= 100) continue;
    const day = m.finishDate ?? m.startDate;
    if (!day || !DAY.test(day)) continue;
    out.push({
      type: "milestone",
      id: m.id,
      day,
      title: `${tag}: ${m.name}`,
      notes: [job.name, m.wbs ? `Schedule item ${m.wbs}` : "", "Milestone"]
        .filter(Boolean)
        .join("\n"),
    });
  }
  return out;
}

/** The day after, for the end of an all-day entry. */
export function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
