import { describe, expect, it } from "vitest";
import { mergeDraft, type DailyDraft, type DraftForm } from "./aiDraft";

const draft: DailyDraft = {
  workPerformed: "Set L2 columns C/3-C/6.",
  safetyNotes: "Toolbox talk: tie-off.",
  delayNotes: "",
  weather: "Windy",
  temperature: "71°F",
  crew: [
    {
      userId: 11,
      name: "Mike",
      jobRoleId: 3,
      taskId: 31,
      stHours: 8,
      otHours: 2,
    },
    {
      userId: 12,
      name: "Dan",
      jobRoleId: 4,
      taskId: null,
      stHours: 8,
      otHours: 0,
    },
  ],
  equipment: [
    { equipmentId: 21, name: "Grove", operatingHours: 6, standbyHours: 2 },
  ],
  progress: [{ taskId: 31, name: "Seq 3", tons: 12.5, pieces: 24, note: null }],
  checks: [],
  photosRead: 0,
  costUsd: 0.01,
};
const empty: DraftForm = {
  head: {
    weather: "",
    temperature: "",
    workPerformed: "",
    safetyNotes: "",
    delayNotes: "",
  },
  crew: [],
  equipment: [],
  progress: [],
};

describe("putting an AI draft into the report form", () => {
  it("fills an empty form", () => {
    const { form, added } = mergeDraft(empty, draft);
    expect(form.head).toEqual({
      weather: "Windy",
      temperature: "71°F",
      workPerformed: "Set L2 columns C/3-C/6.",
      safetyNotes: "Toolbox talk: tie-off.",
      delayNotes: "",
    });
    expect(form.crew).toHaveLength(2);
    expect(form.crew[0]).toEqual({
      userId: 11,
      jobRoleId: 3,
      taskId: 31,
      stHours: 8,
      otHours: 2,
    });
    expect(added).toEqual({ crew: 2, equipment: 1, progress: 1, skipped: 0 });
  });

  it("never overwrites what the foreman already entered", () => {
    const typed: DraftForm = {
      head: {
        ...empty.head,
        weather: "Clear",
        workPerformed: "Unloaded 2 trucks.",
      },
      crew: [
        { userId: 11, jobRoleId: 3, taskId: null, stHours: 10, otHours: 0 },
      ],
      equipment: [],
      progress: [{ taskId: 31, tons: 4, pieces: 6, note: "typed" }],
    };
    const { form, added } = mergeDraft(typed, draft);
    expect(form.head.weather).toBe("Clear");
    expect(form.head.workPerformed).toBe(
      "Unloaded 2 trucks.\n\nSet L2 columns C/3-C/6."
    );
    expect(form.crew.find(c => c.userId === 11)!.stHours).toBe(10);
    expect(form.progress).toEqual([
      { taskId: 31, tons: 4, pieces: 6, note: "typed" },
    ]);
    expect(added).toMatchObject({ crew: 1, progress: 0, skipped: 2 });
    // Applying the same draft twice adds nothing more.
    const again = mergeDraft(form, draft);
    expect(again.form.head.workPerformed).toBe(form.head.workPerformed);
    expect(again.added).toMatchObject({ crew: 0, equipment: 0, progress: 0 });
  });
});
