import { describe, expect, it } from "vitest";
import { conflictRows } from "./ConflictReview";
import type { DraftPayload, JobSnapshot } from "./store";

const local: DraftPayload = {
  projectId: 1,
  reportDate: "2026-11-09",
  foremanId: 2,
  weather: "Clear",
  temperature: "85 F",
  workPerformed: "Set beams",
  safetyNotes: "Harness inspection",
  delayNotes: "",
  crew: [{ userId: 2, taskId: 3, jobRoleId: null, stHours: 8, otHours: 1 }],
  equipment: [{ equipmentId: 4, operatingHours: 5, standbyHours: 2 }],
  progress: [{ taskId: 3, tons: 10, pieces: 5, note: "North bay" }],
};
const job: JobSnapshot = {
  id: 1,
  name: "Job",
  cachedAt: "",
  users: [{ id: 2, name: "Alex Foreman" }],
  tasks: [{ id: 3, name: "North sequence" }],
  equipment: [{ id: 4, name: "Main crane" }],
  reports: [],
};
describe("field-facing conflict comparison", () => {
  it("still flags different people when both names are missing from the cache", () => {
    const rows = conflictRows(
      { ...local, foremanId: 98 },
      { report: { ...local, foremanId: 99 } },
      job
    );
    expect(rows.find(r => r.label === "Foreman")).toMatchObject({
      local: "Person not in cached roster",
      server: "Person not in cached roster",
      differs: true,
    });
  });
  it("names all editable field groups and highlights changed work without exposing internal/financial metadata", () => {
    const snapshot = {
      report: {
        ...local,
        workPerformed: "Set columns",
        approvedBy: 999,
        revision: 15,
      },
      crew: local.crew,
      equipment: [{ ...local.equipment[0], cost: 12345 }],
      progress: [
        ...local.progress,
        { taskId: 3, tons: 200, pieces: 1, productionEventId: 77 },
      ],
    };
    const rows = conflictRows(local, snapshot, job);
    expect(rows.map(r => r.label)).toEqual([
      "Report date",
      "Foreman",
      "Weather",
      "Temperature",
      "Work performed",
      "Safety notes",
      "Delay notes",
      "Crew hours",
      "Equipment hours",
      "Manual production",
    ]);
    expect(rows.find(r => r.label === "Work performed")).toMatchObject({
      local: "Set beams",
      server: "Set columns",
      differs: true,
    });
    expect(rows.find(r => r.label === "Crew hours")?.local).toContain(
      "Alex Foreman · North sequence · 8 regular hours, 1 overtime hours"
    );
    expect(rows.find(r => r.label === "Equipment hours")?.local).toContain(
      "Main crane · 5 operating hours, 2 standby hours"
    );
    expect(rows.find(r => r.label === "Manual production")).toMatchObject({
      differs: false,
    });
    expect(JSON.stringify(rows)).not.toMatch(
      /approvedBy|productionEventId|12345|200 tons/
    );
  });
  it("distinguishes a missing cached name from a real zero quantity and includes production notes", () => {
    const rows = conflictRows(
      local,
      {
        report: { ...local },
        crew: [{ ...local.crew[0], userId: 99, stHours: 0 }],
        equipment: [],
        progress: [{ ...local.progress[0], note: "Recount needed" }],
      },
      job
    );
    expect(rows.find(r => r.label === "Crew hours")?.server).toContain(
      "Person not in cached roster"
    );
    expect(rows.find(r => r.label === "Crew hours")?.server).toContain(
      "0 regular hours"
    );
    expect(rows.find(r => r.label === "Manual production")?.server).toContain(
      "Recount needed"
    );
  });
});
