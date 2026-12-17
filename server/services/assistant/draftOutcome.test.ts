import { describe, expect, it } from "vitest";
import { compareDraft } from "./draftOutcome";

const drafted = {
  crew: [
    { userId: 11, stHours: 8, otHours: 2 },
    { userId: 12, stHours: 8, otHours: 2 },
  ],
  equipment: [{ equipmentId: 21, operatingHours: 6, standbyHours: 2 }],
  progress: [{ taskId: 31, tons: 12, pieces: 24 }],
};

describe("compareDraft", () => {
  it("counts a report submitted as drafted as kept", () => {
    const r = compareDraft(drafted, structuredClone(drafted));
    expect(r.hoursKept).toBe(true);
    expect(r.tonsKept).toBe(true);
    expect(r.outcome).toEqual({
      crewChanged: 0,
      crewRemoved: 0,
      equipmentChanged: 0,
      progressChanged: 0,
      linesAdded: 0,
    });
  });

  it("an added person (one the AI missed) doesn't spoil kept hours, but is counted", () => {
    const s = structuredClone(drafted);
    s.crew.push({ userId: 13, stHours: 8, otHours: 0 });
    s.crew.push({ userId: -1, stHours: 8, otHours: 0 }); // typed by name
    const r = compareDraft(drafted, s);
    expect(r.hoursKept).toBe(true);
    expect(r.outcome.linesAdded).toBe(2);
  });

  it("changed or removed hours, and changed tons or pieces, are not kept", () => {
    const s = structuredClone(drafted);
    s.crew[0].otHours = 1.5;
    s.crew.splice(1, 1);
    s.progress[0].pieces = 22;
    s.equipment[0].standbyHours = 0;
    const r = compareDraft(drafted, s);
    expect(r.hoursKept).toBe(false);
    expect(r.tonsKept).toBe(false);
    expect(r.outcome).toMatchObject({
      crewChanged: 1,
      crewRemoved: 1,
      equipmentChanged: 1,
      progressChanged: 1,
    });
  });

  it("a person split into two lines counts as changed", () => {
    const s = structuredClone(drafted);
    s.crew.push({ userId: 11, stHours: 0, otHours: 1 });
    expect(compareDraft(drafted, s).hoursKept).toBe(false);
  });

  it("a draft with no crew or no progress isn't scored on it", () => {
    const r = compareDraft(
      { crew: [], equipment: [], progress: [] },
      structuredClone(drafted)
    );
    expect(r.hoursKept).toBeNull();
    expect(r.tonsKept).toBeNull();
    expect(r.outcome.linesAdded).toBe(4);
  });

  it("ignores rounding noise from stored decimals", () => {
    const s = structuredClone(drafted);
    s.crew[0].stHours = 8.0000001;
    expect(compareDraft(drafted, s).hoursKept).toBe(true);
  });
});
