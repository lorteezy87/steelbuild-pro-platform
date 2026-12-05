import { and, eq } from "drizzle-orm";
import { oauthConnections } from "../../../drizzle/schema";
import { nextDay, type CalendarSource } from "../../../shared/calendarFeed";
import { db } from "../../db";
import { CALENDAR_NAME, type CalendarBackend } from "../calendar/backend";
import { ConnectError } from "../connect/oauth";
import { calendarDelete, calendarGet, calendarWrite, googleId } from "./api";

const mine = (userId: number) =>
  and(
    eq(oauthConnections.userId, userId),
    eq(oauthConnections.provider, "google")
  );

async function storedCalendar(userId: number) {
  const d = await db();
  const [row] = await d
    .select({ id: oauthConnections.externalCalendarId })
    .from(oauthConnections)
    .where(mine(userId))
    .limit(1);
  return row?.id ?? null;
}

const eventBody = (entry: CalendarSource) => ({
  summary: entry.title,
  description: entry.notes,
  // All day: Google takes plain dates, the end being the day after.
  start: { date: entry.day },
  end: { date: nextDay(entry.day) },
  // Shown as free, with no reminder, and nobody invited.
  transparency: "transparent",
  reminders: { useDefault: false },
  // Also brings back an entry the person deleted, which Google keeps as cancelled for a while.
  status: "confirmed",
});

const eventPath = (calendarId: string, externalId: string) =>
  `/calendars/${googleId(calendarId)}/events/${googleId(externalId)}`;

/**
 * Google Calendar. The sign-in can only make calendars of its own and work in those
 * (calendar.app.created): it cannot see the person's main calendar or any other. It cannot list
 * calendars either, so the id of the one it made is kept with the connection.
 */
export const googleCalendar: CalendarBackend = {
  name: "Google Calendar",
  async ensureCalendar(token, userId) {
    const stored = await storedCalendar(userId);
    if (stored)
      try {
        await calendarGet(token, `/calendars/${googleId(stored)}`);
        return stored;
      } catch (error) {
        // The person deleted the calendar: make it again.
        if (!(error instanceof ConnectError) || error.status !== 404)
          throw error;
      }
    const made = await calendarWrite<{ id?: string }>(
      token,
      "POST",
      "/calendars",
      { summary: CALENDAR_NAME }
    );
    if (!made.id)
      throw new ConnectError("Google did not create the calendar.", 502);
    const d = await db();
    await d
      .update(oauthConnections)
      .set({ externalCalendarId: made.id })
      .where(mine(userId));
    return made.id;
  },
  knownCalendar: storedCalendar,
  async create(token, calendarId, entry) {
    const made = await calendarWrite<{ id?: string }>(
      token,
      "POST",
      `/calendars/${googleId(calendarId)}/events`,
      eventBody(entry)
    );
    return made.id;
  },
  async update(token, calendarId, externalId, entry) {
    await calendarWrite(
      token,
      "PATCH",
      eventPath(calendarId, externalId),
      eventBody(entry)
    );
  },
  remove: (token, calendarId, externalId) =>
    calendarDelete(token, eventPath(calendarId, externalId)),
};
