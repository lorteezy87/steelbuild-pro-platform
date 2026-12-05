import type { CalendarSource } from "../../../shared/calendarFeed";

/** This app writes only to a calendar of its own, never to the person's main calendar. */
export const CALENDAR_NAME = "SteelBuild Pro";

export type CalendarProvider = "microsoft" | "google";
export const CALENDAR_PROVIDERS: readonly CalendarProvider[] = [
  "microsoft",
  "google",
];

/** What a calendar service has to be able to do. Each one keeps to a calendar this app made. */
export type CalendarBackend = {
  /** What people call the calendar, for messages: "Outlook calendar". */
  name: string;
  /** The app's own calendar, made on first use. */
  ensureCalendar(token: string, userId: number): Promise<string>;
  /** The app's own calendar if it has one, without making it. Null: there is nothing to remove. */
  knownCalendar(userId: number): Promise<string | null>;
  create(
    token: string,
    calendarId: string,
    entry: CalendarSource
  ): Promise<string | undefined>;
  /** Throws a ConnectError with status 404 when the entry is gone. */
  update(
    token: string,
    calendarId: string,
    externalId: string,
    entry: CalendarSource
  ): Promise<void>;
  /** Something already gone is not an error. */
  remove(token: string, calendarId: string, externalId: string): Promise<void>;
};
