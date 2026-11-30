import { describe, expect, it } from "vitest";
import {
  canEditCell,
  cellExpectation,
  cellPatch,
  filterTaskIds,
  scheduleStats,
  topSelected,
  gridReducer,
  navigateCell,
  parseDate,
  parseDuration,
  parsePercent,
  rowMoveTarget,
  type EditColumn,
  type GridState,
} from "./editing";
import { rowShortcut } from "./RowControls";
import { taskTree, type GanttTask, type WorkCalendar } from "./model";
const calendar: WorkCalendar = {
  hoursPerDay: 8,
  workDays: [1, 2, 3, 4, 5],
  holidays: [{ date: "2026-11-11", name: "Holiday" }],
  workingDates: ["2026-11-14"],
};
function task(id: number, patch: Partial<GanttTask> = {}): GanttTask {
  return {
    id,
    projectId: 7,
    parentId: null,
    sortOrder: id * 10,
    name: `Task ${id}`,
    kind: "task",
    isSummary: false,
    startDate: "2026-11-06",
    finishDate: "2026-11-12",
    durationDays: 4,
    schedulingMode: "auto",
    constraintType: "asap",
    constraintDate: null,
    percentComplete: 0,
    actualStart: null,
    actualFinish: null,
    ...patch,
  } as GanttTask;
}
describe("Gantt forgiving duration and plain-day parsing", () => {
  it.each([
    ["5", 5],
    ["5d", 5],
    ["5 days", 5],
    ["2w", 10],
    [" 2 WEEKS ", 10],
    ["1.5d", 1.5],
    ["1,5d", 1.5],
    ["0", 0],
  ])("parses %s to %s working days", (value, expected) =>
    expect(parseDuration(value, calendar)).toBe(expected)
  );
  it("uses the job's normal working week, not a hardcoded 5/7 days", () =>
    expect(parseDuration("2w", { workDays: [1, 2, 3, 4, 5, 6] })).toBe(12));
  it.each(["", "-1", "NaN", "Infinity", "2001", "3months", "0x20", "5d junk"])(
    "rejects invalid durations %s",
    value => expect(() => parseDuration(value, calendar)).toThrow()
  );
  it.each([
    ["2026-11-08", "iso", "2026-11-08"],
    ["11/8/26", "mdy", "2026-11-08"],
    ["08/11/2026", "dmy", "2026-11-08"],
    ["08 Nov 2026", "dmy", "2026-11-08"],
    ["Nov 8, 2026", "auto", "2026-11-08"],
    ["2026/11/8", "auto", "2026-11-08"],
    ["2/29/2028", "mdy", "2028-02-29"],
    ["11/8", "auto", "2026-11-08"],
    ["8.11.2026", "dmy", "2026-11-08"],
  ] as const)(
    "parses %s in %s format with no timezone conversion",
    (value, format, expected) =>
      expect(parseDate(value, format, 2026)).toBe(expected)
  );
  it.each([
    "",
    "2026-02-29",
    "2026-02-31",
    "2026-00-11",
    "2026-13-01",
    "2026-11-00",
    "2026-11-31",
    "tomorrow",
    "2026-11-08T00:00:00Z",
  ])("rejects invalid or timestamp dates %s", value =>
    expect(() => parseDate(value, "iso")).toThrow()
  );
  it.each([
    ["0", 0],
    ["25%", 25],
    [" 100 % ", 100],
    ["25,5", 25.5],
  ])("parses %s percent", (value, expected) =>
    expect(parsePercent(value)).toBe(expected)
  );
  it.each(["", "-2", "101", "abc", "10%%"])(
    "rejects invalid percentages %s",
    value => expect(() => parsePercent(value)).toThrow()
  );
});
describe("Gantt saves preserve server scheduling semantics", () => {
  it("uses SNET for automatic starts and snaps non-working days", () =>
    expect(
      cellPatch(task(1), "startDate", "11/7/2026", calendar, "mdy")
    ).toEqual({ constraintType: "snet", constraintDate: "2026-11-09" }));
  it("shifts manual start/finish across holidays and working exceptions", () =>
    expect(
      cellPatch(
        task(1, { schedulingMode: "manual" }),
        "startDate",
        "11/7/2026",
        calendar,
        "mdy"
      )
    ).toEqual({ startDate: "2026-11-09", finishDate: "2026-11-13" }));
  it("resizes a manual duration by working days instead of letting old finish override it", () =>
    expect(
      cellPatch(
        task(1, { schedulingMode: "manual" }),
        "durationDays",
        "6d",
        calendar,
        "mdy"
      )
    ).toEqual({ durationDays: 6, finishDate: "2026-11-14" }));
  it("automatic finish edits change duration and do not disable logic or replace constraints", () =>
    expect(
      cellPatch(task(1), "finishDate", "11/14/2026", calendar, "mdy")
    ).toEqual({ durationDays: 6 }));
  it("rolls a nonworking finish backward and rejects a finish before start", () => {
    expect(
      cellPatch(
        task(1, { schedulingMode: "manual" }),
        "finishDate",
        "11/15/2026",
        calendar,
        "mdy"
      )
    ).toEqual({ durationDays: 6, finishDate: "2026-11-14" });
    expect(() =>
      cellPatch(task(1), "finishDate", "11/5/2026", calendar, "mdy")
    ).toThrow("before");
  });
  it("keeps milestones zero-duration and same-day", () => {
    expect(() =>
      cellPatch(
        task(1, { kind: "milestone" }),
        "durationDays",
        "2d",
        calendar,
        "mdy"
      )
    ).toThrow("zero");
    expect(
      cellPatch(
        task(1, { kind: "milestone", schedulingMode: "manual" }),
        "startDate",
        "11/9/2026",
        calendar,
        "mdy"
      )
    ).toEqual({ startDate: "2026-11-09", finishDate: "2026-11-09" });
  });
  it("does not send edit-only fields with percent complete", () =>
    expect(
      cellPatch(task(1), "percentComplete", "25%", calendar, "mdy")
    ).toEqual({ percentComplete: 25 }));
  it("rejects blank/overlong names without losing the input", () => {
    expect(() => cellPatch(task(1), "name", "  ", calendar, "mdy")).toThrow();
    expect(() =>
      cellPatch(task(1), "name", "x".repeat(256), calendar, "mdy")
    ).toThrow();
    expect(
      cellPatch(task(1), "name", " Erect steel ", calendar, "mdy")
    ).toEqual({ name: "Erect steel" });
  });
});
describe("Gantt rights and rolled-up fields", () => {
  const columns: EditColumn[] = [
    "name",
    "durationDays",
    "startDate",
    "finishDate",
    "percentComplete",
  ];
  it("allows progress-only users to edit % only", () =>
    expect(
      columns.filter(c =>
        canEditCell(c, false, { edit: false, progress: true })
      )
    ).toEqual(["percentComplete"]));
  it("keeps read-only users read-only", () =>
    expect(
      columns.some(c => canEditCell(c, false, { edit: false, progress: false }))
    ).toBe(false));
  it("allows task.edit to change progress without a separate progress grant", () =>
    expect(
      columns.every(c => canEditCell(c, false, { edit: true, progress: false }))
    ).toBe(true));
  it("summary dates, duration and percent are always rolled-up/read-only", () =>
    expect(
      columns.filter(c => canEditCell(c, true, { edit: true, progress: true }))
    ).toEqual(["name"]));
  it("progress-only cannot rename a summary", () =>
    expect(canEditCell("name", true, { edit: false, progress: true })).toBe(
      false
    ));
});
describe("Gantt filter keeps parents without flattening/reclassifying summary rows", () => {
  const tasks = [
    task(1, { name: "Root" }),
    task(2, { parentId: 1, name: "Sequence" }),
    task(3, { parentId: 2, name: "Erect columns", isCritical: true }),
    task(4, { parentId: 1, name: "Bolt", percentComplete: 100 }),
    task(5, { name: "Other", percentComplete: 100 }),
  ];
  it("includes every ancestor of a name match and no unrelated siblings", () =>
    expect([...filterTaskIds(tasks, "ERECT", "all")].sort()).toEqual([
      1, 2, 3,
    ]));
  it("keeps parents of critical tasks", () =>
    expect([...filterTaskIds(tasks, "", "critical")].sort()).toEqual([
      1, 2, 3,
    ]));
  it("combines search and progress filters", () =>
    expect([...filterTaskIds(tasks, "Bolt", "incomplete")]).toEqual([]));
  it("retains original summary identity when children are filtered out", () => {
    const keep = filterTaskIds(tasks, "Root", "all");
    expect(
      taskTree(tasks, new Set())
        .filter(r => keep.has(r.task.id))
        .map(r => [r.task.id, r.summary])
    ).toEqual([[1, true]]);
  });
  it("terminates even with a corrupt parent cycle", () =>
    expect(
      [
        ...filterTaskIds(
          [task(1, { parentId: 2 }), task(2, { parentId: 1 })],
          "Task 1",
          "all"
        ),
      ].sort()
    ).toEqual([1, 2]));
});
describe("Gantt navigation and edit state machine", () => {
  const rows = taskTree([task(1), task(2)], new Set());
  const columns: EditColumn[] = ["name", "startDate", "percentComplete"];
  it("moves vertically, horizontally and wraps Tab/Shift+Tab in visible columns", () => {
    expect(
      navigateCell({ taskId: 1, column: "startDate" }, "down", rows, columns)
    ).toEqual({ taskId: 2, column: "startDate" });
    expect(
      navigateCell({ taskId: 1, column: "name" }, "right", rows, columns)
    ).toEqual({ taskId: 1, column: "startDate" });
    expect(
      navigateCell(
        { taskId: 1, column: "percentComplete" },
        "tab",
        rows,
        columns
      )
    ).toEqual({ taskId: 2, column: "name" });
    expect(
      navigateCell({ taskId: 2, column: "name" }, "backtab", rows, columns)
    ).toEqual({ taskId: 1, column: "percentComplete" });
  });
  it("clamps at the grid boundaries, including empty rows", () => {
    const cell = { taskId: 1, column: "name" as const };
    expect(navigateCell(cell, "up", rows, columns)).toEqual(cell);
    expect(navigateCell(cell, "left", rows, columns)).toEqual(cell);
    expect(navigateCell(cell, "backtab", rows, columns)).toEqual(cell);
    expect(navigateCell(cell, "down", [], columns)).toEqual(cell);
  });
  it("retains typed value on save failure and prevents replacing a dirty cell", () => {
    const cell = { taskId: 1, column: "name" as const };
    let state: GridState = { active: cell, draft: null };
    state = gridReducer(state, {
      type: "begin",
      cell,
      task: task(1),
      text: "Typed",
    });
    state = gridReducer(state, { type: "saving" });
    expect(gridReducer(state, { type: "cancel" })).toEqual(state);
    state = gridReducer(state, { type: "failure", error: "Network lost" });
    expect(state.draft?.text).toBe("Typed");
    expect(state.draft?.saving).toBe(false);
    expect(
      gridReducer(state, {
        type: "begin",
        cell: { taskId: 2, column: "name" },
        task: task(2),
        text: "other",
      })
    ).toEqual(state);
    expect(
      gridReducer(state, {
        type: "activate",
        cell: { taskId: 2, column: "name" },
      })
    ).toEqual(state);
    expect(gridReducer(state, { type: "cancel" }).draft).toBeNull();
  });
  it("keeps conflict drafts and clears them only after a successful save or explicit cancel", () => {
    const cell = { taskId: 1, column: "percentComplete" as const };
    let state = gridReducer(
      { active: null, draft: null },
      { type: "begin", cell, task: task(1), text: "40" }
    );
    state = gridReducer(state, {
      type: "failure",
      error: "Changed",
      conflict: true,
    });
    expect(state.draft).toMatchObject({ text: "40", conflict: true });
    expect(
      gridReducer(state, {
        type: "saved",
        next: { taskId: 2, column: "percentComplete" },
      })
    ).toEqual({
      active: { taskId: 2, column: "percentComplete" },
      draft: null,
    });
  });
  it("expects only the edited field and explicitly written scheduling fields", () => {
    expect(cellExpectation(task(1), "name", { name: "Changed" })).toEqual({
      name: "Task 1",
    });
    expect(
      cellExpectation(task(1), "durationDays", { durationDays: 6 })
    ).toEqual({ durationDays: 4 });
    expect(
      cellExpectation(task(1), "startDate", {
        constraintType: "snet",
        constraintDate: "2026-11-09",
      })
    ).toEqual({ startDate: "2026-11-06" });
    expect(cellExpectation(task(1), "finishDate", { durationDays: 6 })).toEqual(
      { finishDate: "2026-11-12", durationDays: 4 }
    );
    expect(
      cellExpectation(task(1), "startDate", {
        startDate: "2026-11-09",
        finishDate: "2026-11-13",
      })
    ).toEqual({ startDate: "2026-11-06", finishDate: "2026-11-12" });
    expect(
      cellExpectation(task(1), "percentComplete", { percentComplete: 40 })
    ).toEqual({ percentComplete: 0 });
  });
  it("reloads the latest original without replacing the user's typed value", () => {
    let state = gridReducer(
      { active: null, draft: null },
      {
        type: "begin",
        cell: { taskId: 1, column: "name" },
        task: task(1),
        text: "My draft",
      }
    );
    state = gridReducer(state, {
      type: "failure",
      error: "Changed",
      conflict: true,
    });
    const latest = task(1, { name: "Someone else's name" });
    state = gridReducer(state, { type: "rebase", task: latest });
    expect(state.draft).toMatchObject({
      original: latest,
      text: "My draft",
      conflict: false,
      error: null,
      saving: false,
    });
  });
});
describe("Gantt row targets and shortcuts reuse bulk WBS move semantics", () => {
  const tasks = [
    task(1),
    task(2),
    task(3),
    task(4, { parentId: 2 }),
    task(5, { parentId: 2 }),
  ];
  it("plans up/down among siblings, not the next visible descendant", () => {
    expect(rowMoveTarget(tasks, tasks[1], "up")).toEqual({
      parentId: null,
      beforeId: 1,
    });
    expect(rowMoveTarget(tasks, tasks[1], "down")).toEqual({
      parentId: null,
      beforeId: null,
    });
    expect(rowMoveTarget(tasks, tasks[2], "down")).toBeNull();
  });
  it("indents beneath previous sibling and outdents after the parent subtree", () => {
    expect(rowMoveTarget(tasks, tasks[1], "indent")).toEqual({
      parentId: 1,
      beforeId: null,
    });
    expect(rowMoveTarget(tasks, tasks[3], "outdent")).toEqual({
      parentId: null,
      beforeId: 3,
    });
    expect(rowMoveTarget(tasks, tasks[0], "outdent")).toBeNull();
  });
  const base = {
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
  };
  it("maps insert, delete and Alt arrows without capturing ordinary typing", () => {
    expect(rowShortcut({ ...base, key: "Insert" })).toBe("below");
    expect(rowShortcut({ ...base, key: "Insert", altKey: true })).toBe(
      "subtask"
    );
    expect(rowShortcut({ ...base, key: "Insert", shiftKey: true })).toBe(
      "milestone"
    );
    expect(rowShortcut({ ...base, key: "ArrowRight", altKey: true })).toBe(
      "indent"
    );
    expect(rowShortcut({ ...base, key: "Delete" })).toBe("delete");
    expect(rowShortcut({ ...base, key: "Enter", ctrlKey: true })).toBe("open");
    expect(rowShortcut({ ...base, key: "f" })).toBeNull();
  });
});

describe("Schedule filters and summary numbers", () => {
  const today = "2026-12-08";
  const tasks = [
    task(1, { name: "Building A", isSummary: true }),
    task(2, {
      parentId: 1,
      name: "Erect columns",
      durationDays: 6,
      percentComplete: 50,
      startDate: "2026-12-01",
      finishDate: "2026-12-04",
    }),
    task(3, {
      parentId: 1,
      name: "Bolt-up",
      durationDays: 2,
      percentComplete: 0,
      startDate: "2026-12-10",
      finishDate: "2026-12-11",
      isCritical: true,
    }),
    task(4, {
      parentId: 1,
      name: "Deck",
      durationDays: 2,
      percentComplete: 100,
      startDate: "2026-11-20",
      finishDate: "2026-11-21",
    }),
    task(5, {
      name: "Punch list",
      durationDays: 2,
      percentComplete: 0,
      startDate: "2027-01-04",
      finishDate: "2027-01-05",
      scheduleHealth: "delayed",
    }),
  ];
  it("late keeps unfinished rows past their finish or marked delayed, with their parents", () =>
    expect(
      [...filterTaskIds(tasks, "", "late", undefined, today)].sort()
    ).toEqual([1, 2, 5]));
  it("this week keeps unfinished rows with work in the next seven days", () =>
    expect(
      [...filterTaskIds(tasks, "", "week", undefined, today)].sort()
    ).toEqual([1, 3]));
  it("this week needs a date to count from", () =>
    expect([...filterTaskIds(tasks, "", "week")]).toEqual([]));
  it("counts detail rows only and weights percent complete by work days", () =>
    expect(scheduleStats(tasks, id => id === 3, today)).toEqual({
      tasks: 4,
      complete: 42,
      late: 2,
      blocked: 1,
      critical: 1,
      finish: "2027-01-05",
    }));
  it("gives zeros for an empty schedule", () =>
    expect(scheduleStats([])).toEqual({
      tasks: 0,
      complete: 0,
      late: 0,
      blocked: 0,
      critical: 0,
      finish: null,
    }));
  it("drops selected rows that sit under another selected row", () =>
    expect(topSelected(tasks, [1, 2, 5]).map(t => t.id)).toEqual([1, 5]));
  it("Ctrl+D duplicates a row", () =>
    expect(
      rowShortcut({
        key: "d",
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      })
    ).toBe("duplicate"));
});
