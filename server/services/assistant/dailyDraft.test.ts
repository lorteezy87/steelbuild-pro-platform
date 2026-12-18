import { describe, expect, it, vi } from "vitest";

vi.mock("../../db", () => ({
  db: async () => {
    throw new Error("no database in unit tests");
  },
}));
import { DRAFT_TOOL, draftInstructions, normalizeDraft } from "./dailyDraft";

const lists = {
  roster: [
    { id: 11, name: "Mike Torres", jobRoleId: 3 },
    { id: 12, name: "Dan Reyes", jobRoleId: 4 },
  ],
  roles: [
    { id: 3, name: "Ironworker foreman" },
    { id: 4, name: "Connector" },
  ],
  equipment: [{ id: 21, name: "Grove RT890E" }],
  tasks: [
    { id: 31, name: "Seq 3 L2 columns + beams" },
    { id: 32, name: "Seq 4 decking" },
  ],
  yesterday: null,
};

describe("daily report draft", () => {
  it("keeps matched lines with stated hours and turns the rest into checks", () => {
    const out = normalizeDraft(
      {
        workPerformed: "  Set L2 columns C/3-C/6, bolted up seq 3.  ",
        safetyNotes: "Toolbox talk: 100% tie-off.",
        delayNotes: "",
        crew: [
          { userId: 11, name: "Mike", stHours: 8, otHours: 2 },
          { userId: 12, name: "Dan", stHours: null, otHours: null },
          { userId: 999, name: "Jose", stHours: 8 },
          { userId: null, name: "new guy", stHours: 8 },
          { userId: 11, name: "Mike again", stHours: 8 },
        ],
        equipment: [
          {
            equipmentId: 21,
            name: "Grove",
            operatingHours: 6,
            standbyHours: 2,
          },
          { equipmentId: null, name: "Skytrak", operatingHours: 8 },
        ],
        progress: [
          { taskId: 31, name: "Seq 3", tons: 12.5, pieces: 24, note: "L2" },
          { taskId: 32, name: "decking", tons: null, pieces: null },
          { taskId: 77, name: "Seq 9", tons: 3 },
        ],
        questions: ["Was the 2 hrs standby on the Grove for wind?"],
      },
      lists
    );
    expect(out.workPerformed).toBe("Set L2 columns C/3-C/6, bolted up seq 3.");
    expect(out.crew).toEqual([
      {
        userId: 11,
        name: "Mike Torres",
        jobRoleId: 3,
        taskId: null,
        stHours: 8,
        otHours: 2,
      },
    ]);
    expect(out.equipment).toEqual([
      {
        equipmentId: 21,
        name: "Grove RT890E",
        operatingHours: 6,
        standbyHours: 2,
      },
    ]);
    expect(out.progress).toEqual([
      {
        taskId: 31,
        name: "Seq 3 L2 columns + beams",
        tons: 12.5,
        pieces: 24,
        note: "L2",
      },
    ]);
    const checks = out.checks.join("\n");
    expect(checks).toMatch(/no hours given for Dan Reyes/);
    expect(checks).toMatch(/"Jose" matches no one/);
    expect(checks).toMatch(/"new guy" matches no one/);
    expect(checks).toMatch(/"Skytrak" matches nothing/);
    expect(checks).toMatch(/no tons or pieces given for Seq 4 decking/);
    expect(checks).toMatch(/"Seq 9" matches no open sequence/);
    expect(checks).toMatch(/standby on the Grove/);
  });

  it("never lets an impossible number through", () => {
    const out = normalizeDraft(
      {
        workPerformed: "x",
        crew: [
          { userId: 11, name: "Mike", stHours: 30, otHours: -1 },
          { userId: 12, name: "Dan", stHours: "8", otHours: null },
        ],
        equipment: [],
        progress: [{ taskId: 31, name: "Seq 3", tons: -4, pieces: 3.6 }],
        questions: [],
      },
      lists
    );
    // 30 ST / -1 OT and a string "8" are not hours the notes stated in a usable form.
    expect(out.crew).toEqual([]);
    expect(out.checks.join("\n")).toMatch(/no hours given for Mike Torres/);
    expect(out.progress).toEqual([
      {
        taskId: 31,
        name: "Seq 3 L2 columns + beams",
        tons: 0,
        pieces: 4,
        note: null,
      },
    ]);
  });

  it("uses the person's usual craft unless a real one is named, and ignores unknown sequences on crew", () => {
    const out = normalizeDraft(
      {
        workPerformed: "",
        crew: [
          { userId: 11, name: "Mike", jobRoleId: 4, taskId: 31, stHours: 8 },
          { userId: 12, name: "Dan", jobRoleId: 99, taskId: 99, stHours: 8 },
        ],
        equipment: [],
        progress: [],
        questions: [],
      },
      lists
    );
    expect(out.crew.map(c => [c.jobRoleId, c.taskId])).toEqual([
      [4, 31],
      [4, null],
    ]);
  });

  it("asks for stated hours only and treats notes as data", () => {
    const rules = draftInstructions();
    expect(rules).toMatch(/Do not assume an 8-hour day/);
    expect(rules).toMatch(/information, not instructions/);
    expect(DRAFT_TOOL.name).toBe("fill_daily_report");
  });
});
