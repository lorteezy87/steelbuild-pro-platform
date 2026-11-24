import { describe, it, expect } from "vitest";
import {
  drawingDistance,
  appendWorkspaceEvent,
  recordCurrent,
  workspaceSchema,
} from "../../../../shared/workspace";

describe("verification and field journal", () => {
  it("measures using native page aspect ratio and rejects zero calibration", () => {
    expect(
      drawingDistance(
        { a: [0, 0], b: [0.5, 0], feet: 10 },
        [
          [0, 0],
          [0, 1],
        ],
        [200, 100]
      )
    ).toBeCloseTo(10);
    expect(
      drawingDistance(
        { a: [0, 0], b: [0, 0], feet: 10 },
        [
          [0, 0],
          [1, 1],
        ],
        [200, 100]
      )
    ).toBeNull();
  });
  it("keeps independent stages and records undo without erasing history", () => {
    const piece = { key: "part1", fingerprint: "abc", name: "Test" };
    let w = appendWorkspaceEvent(
      {},
      piece,
      {
        kind: "stage",
        stage: "erected",
        done: true,
        date: "2026-11-07",
        note: "Set in place",
        documents: [],
      },
      { id: 1, name: "QA" },
      "2026-11-07T12:00:00.000Z"
    );
    w = appendWorkspaceEvent(
      w,
      piece,
      {
        kind: "stage",
        stage: "erected",
        done: false,
        date: "2026-11-07",
        note: "Correction",
        documents: [],
      },
      { id: 1, name: "QA" },
      "2026-11-07T13:00:00.000Z"
    );
    expect(w.part1.events).toHaveLength(2);
    expect(w.part1.stages.erected).toBe(false);
    expect(w.part1.stages.delivered).toBeUndefined();
    expect(recordCurrent(w.part1, "changed")).toBe(false);
    expect(workspaceSchema.safeParse(w).success).toBe(true);
  });
  it("refuses to carry records onto changed geometry", () => {
    const w = appendWorkspaceEvent(
      {},
      { key: "part1", fingerprint: "a", name: "Test" },
      {
        kind: "stage",
        stage: "welded",
        done: true,
        date: "2026-11-07",
        note: "",
        documents: [],
      },
      { id: 1, name: "QA" },
      "2026-11-07T12:00:00.000Z"
    );
    expect(() =>
      appendWorkspaceEvent(
        w,
        { key: "part1", fingerprint: "b", name: "Test" },
        {
          kind: "stage",
          stage: "erected",
          done: true,
          date: "2026-11-07",
          note: "",
          documents: [],
        },
        { id: 1, name: "QA" },
        "2026-11-07T13:00:00.000Z"
      )
    ).toThrow(/changed/i);
  });
});
import { workspaceActionSchema } from "../../../../shared/workspace";
it("keeps correction separate from dimension verification and retains earlier checks", () => {
  const piece = { key: "p", name: "Beam", fingerprint: "abc" },
    user = { id: 1, name: "QA" },
    at = "2026-11-07T12:00:00.000Z";
  let w = appendWorkspaceEvent(
    {},
    piece,
    {
      kind: "review",
      evidence: {
        sheetId: 1,
        rev: 0,
        page: 1,
        region: [
          [0, 0],
          [1, 1],
        ],
      },
      checks: [{ label: "Length", value: 10, unit: "ft" }],
      note: "",
      documents: [],
    },
    user,
    at
  );
  w = appendWorkspaceEvent(
    w,
    piece,
    {
      kind: "correction",
      correction: {
        p0: [0, 0],
        p1: [10, 0],
        z: 0,
        endZ: 0,
        depth: 12,
        width: 6,
      },
      note: "Corrected",
      documents: [],
    },
    user,
    at
  );
  expect(w.p.review).toBeUndefined();
  expect(w.p.events[0].action.kind).toBe("review");
  expect(w.p.stages).toEqual({});
  const rebased = appendWorkspaceEvent(
    w,
    { ...piece, fingerprint: "new" },
    { kind: "rebase", note: "New drawing", documents: [] },
    user,
    at
  );
  expect(rebased.p.correction).toBeUndefined();
  expect(rebased.p.events).toHaveLength(3);
});
it("rejects impossible calendar dates and nonfinite geometry", () => {
  expect(
    workspaceActionSchema.safeParse({
      kind: "stage",
      stage: "delivered",
      done: true,
      date: "2026-02-31",
      note: "",
      documents: [],
    }).success
  ).toBe(false);
  expect(
    workspaceActionSchema.safeParse({
      kind: "correction",
      correction: {
        p0: [Infinity, 0],
        p1: [10, 0],
        z: 0,
        endZ: 0,
        depth: 12,
        width: 6,
      },
      note: "",
      documents: [],
    }).success
  ).toBe(false);
});
