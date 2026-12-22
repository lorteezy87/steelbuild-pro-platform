import { describe, expect, it } from "vitest";
import {
  DEFAULT_RESPONSE_DAYS,
  clockInputs,
  computeSla,
  startOfDayInTz,
} from "./services/wf";
import { isOverdue } from "./routers/field";

type Policy = Parameters<typeof computeSla>[1][number];
const policy = (p: Partial<Policy>): Policy =>
  ({
    id: 1,
    appId: 1,
    stateId: 10,
    priority: null,
    source: "fixed",
    hours: 72,
    atRiskPct: 75,
    action: "mark_delayed",
    toStateId: null,
    ...p,
  }) as Policy;

const TZ = "America/Phoenix"; // UTC-7 all year
// Logged Wednesday 2026-12-16 at 10:00 Phoenix time.
const logged = new Date("2026-12-16T17:00:00Z");
const item = {
  stateId: 10,
  priority: "normal",
  stateEnteredAt: logged,
  createdAt: logged,
  dueDate: null as string | null,
};

describe("contract-notice clocks start when the event happened", () => {
  const notice = [policy({ source: "project_notice" })];

  it("a delay on Monday logged on Wednesday has Monday's 72-hour window", () => {
    const r = computeSla(item, notice, 72, TZ, { eventDay: "2026-12-14" });
    expect(r.basis).toBe("event");
    // Monday 00:00 Phoenix = 07:00Z; + 72 h = Thursday 00:00 Phoenix.
    expect(r.startedAt?.toISOString()).toBe("2026-12-14T07:00:00.000Z");
    expect(r.slaDueAt?.toISOString()).toBe("2026-12-17T07:00:00.000Z");
    // At risk at 75% of the window: 54 h after Monday 00:00.
    expect(r.slaAtRiskAt?.toISOString()).toBe("2026-12-16T13:00:00.000Z");
  });

  it("with no event date the clock runs from creation, as before", () => {
    const r = computeSla(item, notice, 72, TZ);
    expect(r.basis).toBe("created");
    expect(r.slaDueAt?.toISOString()).toBe("2026-12-19T17:00:00.000Z");
  });

  it("an event date after the item was entered never lengthens the window", () => {
    const r = computeSla(item, notice, 72, TZ, { eventDay: "2026-12-20" });
    expect(r.basis).toBe("created");
    expect(r.slaDueAt?.toISOString()).toBe("2026-12-19T17:00:00.000Z");
  });

  it("an event date on the day it is logged starts at that midnight", () => {
    const r = computeSla(item, notice, 72, TZ, { eventDay: "2026-12-16" });
    expect(r.basis).toBe("event");
    expect(r.startedAt?.toISOString()).toBe("2026-12-16T07:00:00.000Z");
  });

  it("ignores a value that is not a date", () => {
    const r = computeSla(item, notice, 72, TZ, { eventDay: "Monday" });
    expect(r.basis).toBe("created");
  });

  it("midnight is worked out in the org time zone", () => {
    expect(startOfDayInTz("2026-07-01", TZ).toISOString()).toBe(
      "2026-07-01T07:00:00.000Z"
    );
    // New York is UTC-5 in winter.
    expect(startOfDayInTz("2026-12-14", "America/New_York").toISOString()).toBe(
      "2026-12-14T05:00:00.000Z"
    );
  });
});

describe("due-date clocks without a due date", () => {
  const due = [policy({ source: "due_date" })];

  it("an RFI with no required response date gets the default 7-day clock", () => {
    const r = computeSla(item, due, 72, TZ, {
      defaultResponseHours: DEFAULT_RESPONSE_DAYS * 24,
    });
    expect(r.basis).toBe("default");
    expect(r.slaDueAt?.toISOString()).toBe("2026-12-23T17:00:00.000Z");
  });

  it("a due date, when set, wins over the default", () => {
    const r = computeSla({ ...item, dueDate: "2026-12-18" }, due, 72, TZ, {
      defaultResponseHours: 168,
    });
    expect(r.basis).toBe("due_date");
    expect(r.slaDueAt?.toISOString()).toBe("2026-12-19T06:59:59.000Z");
  });

  it("a default of 0 days means no clock until a due date is set", () => {
    const r = computeSla(item, due, 72, TZ, { defaultResponseHours: 0 });
    expect(r.slaDueAt).toBeNull();
    expect(r.policyId).toBe(1);
  });
});

describe("clock settings from the log type", () => {
  it("reads event_date by default and 7 days when nothing is set", () => {
    expect(clockInputs({ config: null }, { event_date: "2026-12-14" })).toEqual(
      { eventDay: "2026-12-14", defaultResponseHours: 168 }
    );
  });

  it("uses the configured field and days", () => {
    expect(
      clockInputs(
        { config: { eventDateField: "identified_on", defaultResponseDays: 10 } },
        { identified_on: "2026-12-01", event_date: "2026-12-10" }
      )
    ).toEqual({ eventDay: "2026-12-01", defaultResponseHours: 240 });
    expect(
      clockInputs({ config: { defaultResponseDays: 0 } }, {})
    ).toEqual({ eventDay: null, defaultResponseHours: 0 });
  });
});

describe("past due on the field Today screen", () => {
  const today = "2026-12-17";
  it("counts an item past its deadline clock even with no due date", () => {
    expect(isOverdue({ dueDate: null, slaStatus: "delayed" }, today)).toBe(true);
  });
  it("still counts a past due date", () => {
    expect(isOverdue({ dueDate: "2026-12-16", slaStatus: "ok" }, today)).toBe(
      true
    );
  });
  it("does not count an item that is only at risk", () => {
    expect(isOverdue({ dueDate: null, slaStatus: "at_risk" }, today)).toBe(
      false
    );
    expect(isOverdue({ dueDate: "2026-12-17", slaStatus: "ok" }, today)).toBe(
      false
    );
  });
});
