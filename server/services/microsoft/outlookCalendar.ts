import { nextDay, type CalendarSource } from "../../../shared/calendarFeed";
import { CALENDAR_NAME, type CalendarBackend } from "../calendar/backend";
import { ConnectError } from "../connect/oauth";
import { graphDelete, graphGet, graphId, graphWrite } from "./graph";

const eventBody = (entry: CalendarSource) => ({
  subject: entry.title,
  body: { contentType: "text", content: entry.notes },
  isAllDay: true,
  start: { dateTime: `${entry.day}T00:00:00`, timeZone: "UTC" },
  end: { dateTime: `${nextDay(entry.day)}T00:00:00`, timeZone: "UTC" },
  showAs: "free",
  isReminderOn: false,
});

/** Outlook, through Microsoft Graph. Entries go in a calendar named for this app, found by that name. */
export const outlookCalendar: CalendarBackend = {
  name: "Outlook calendar",
  async ensureCalendar(token) {
    const list = await graphGet<{ value?: { id?: string; name?: string }[] }>(
      token,
      "/me/calendars",
      { $select: "id,name", $top: "100" }
    );
    const found = list.value?.find(c => c.name === CALENDAR_NAME && c.id);
    if (found?.id) return found.id;
    const made = await graphWrite<{ id?: string }>(
      token,
      "POST",
      "/me/calendars",
      { name: CALENDAR_NAME }
    );
    if (!made.id)
      throw new ConnectError("Microsoft 365 did not create the calendar.", 502);
    return made.id;
  },
  // Graph addresses an entry by its own id, so removal needs no calendar.
  knownCalendar: async () => "",
  async create(token, calendarId, entry) {
    const made = await graphWrite<{ id?: string }>(
      token,
      "POST",
      `/me/calendars/${graphId(calendarId)}/events`,
      eventBody(entry)
    );
    return made.id;
  },
  async update(token, _calendarId, externalId, entry) {
    await graphWrite(
      token,
      "PATCH",
      `/me/events/${graphId(externalId)}`,
      eventBody(entry)
    );
  },
  remove: (token, _calendarId, externalId) =>
    graphDelete(token, `/me/events/${graphId(externalId)}`),
};
