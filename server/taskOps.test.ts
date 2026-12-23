import { describe, expect, it } from "vitest";
import {
  leafIds,
  mergeAssignments,
  planMove,
  planShift,
  resolveDrop,
  restoreMoves,
  structureBlock,
  structureMoves,
  topLevelSelection,
  wbsOrder,
  zoneFor,
  type WbsNode,
} from "../shared/taskOps";

/*
 * 1  Precon (10)
 *    2 Submittals (20)
 *    3 Mobilize (30)
 * 4  Sequence 1 (40)
 *    5 Columns (50)
 *    6 Beams (60)
 * 7  Sequence 2 (70)  — leaf sequence, no children yet
 */
const nodes: WbsNode[] = [
  { id: 1, parentId: null, sortOrder: 0 },
  { id: 2, parentId: 1, sortOrder: 0 },
  { id: 3, parentId: 1, sortOrder: 10 },
  { id: 4, parentId: null, sortOrder: 10 },
  { id: 5, parentId: 4, sortOrder: 0 },
  { id: 6, parentId: 4, sortOrder: 10 },
  { id: 7, parentId: null, sortOrder: 20 },
];

describe("WBS order and selection", () => {
  it("walks depth-first", () => {
    expect(wbsOrder(nodes)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it("drops children of selected parents", () => {
    expect(topLevelSelection(nodes, [5, 4, 2])).toEqual([2, 4]);
  });
  it("expands summaries to detail tasks", () => {
    expect(leafIds(nodes, [4, 7])).toEqual([5, 6, 7]);
    expect(leafIds(nodes, [1, 3])).toEqual([2, 3]);
  });
});

describe("planMove", () => {
  it("moves a task into a leaf sequence and flags the summary conversion", () => {
    const plan = planMove(nodes, [6], 7, null);
    expect(plan).toMatchObject({
      ok: true,
      moved: [6],
      order: [6],
      parentId: 7,
      parentBecomesSummary: true,
    });
  });
  it("keeps WBS order for multi-row moves and anchors before a row", () => {
    const plan = planMove(nodes, [6, 2], 4, 5);
    expect(plan).toMatchObject({
      ok: true,
      moved: [2, 6],
      order: [2, 6, 5],
      parentBecomesSummary: false,
    });
  });
  it("re-anchors when the anchor row is itself moving", () => {
    const plan = planMove(nodes, [1], null, 1);
    expect(plan.ok).toBe(false);
    const plan2 = planMove(nodes, [4], null, 4);
    expect(plan2.ok).toBe(false);
    const plan3 = planMove(nodes, [1, 4], null, 4);
    // 1 and 4 move together to the slot before 7 — WBS order [1, 4, 7] is unchanged
    expect(plan3.ok).toBe(false);
    const plan4 = planMove(nodes, [7], null, 1);
    expect(plan4).toMatchObject({ ok: true, order: [7, 1, 4] });
  });
  it("blocks moving a task under its own subtree", () => {
    expect(planMove(nodes, [4], 5, null)).toEqual({
      ok: false,
      error: "A task cannot be moved under itself",
    });
  });
  it("rejects an anchor from a different parent", () => {
    expect(planMove(nodes, [6], null, 2).ok).toBe(false);
  });
});

describe("resolveDrop / zoneFor", () => {
  const expanded = () => true;
  it("maps zones to parent and anchor", () => {
    expect(resolveDrop(nodes, 5, "before", expanded)).toEqual({
      parentId: 4,
      beforeId: 5,
    });
    expect(resolveDrop(nodes, 5, "after", expanded)).toEqual({
      parentId: 4,
      beforeId: 6,
    });
    expect(resolveDrop(nodes, 6, "after", expanded)).toEqual({
      parentId: 4,
      beforeId: null,
    });
    expect(resolveDrop(nodes, 7, "into", expanded)).toEqual({
      parentId: 7,
      beforeId: null,
    });
  });
  it("treats 'after' an expanded summary as its first child, collapsed as next sibling", () => {
    expect(resolveDrop(nodes, 4, "after", expanded)).toEqual({
      parentId: 4,
      beforeId: 5,
    });
    expect(resolveDrop(nodes, 4, "after", () => false)).toEqual({
      parentId: null,
      beforeId: 7,
    });
  });
  it("splits rows into thirds only when nesting is allowed", () => {
    expect(zoneFor(2, 40, true)).toBe("before");
    expect(zoneFor(20, 40, true)).toBe("into");
    expect(zoneFor(38, 40, true)).toBe("after");
    expect(zoneFor(15, 40, false)).toBe("before");
    expect(zoneFor(25, 40, false)).toBe("after");
  });
});

describe("planShift", () => {
  // Simple calendar: every day is a work day.
  const add = (d: string, n: number) => {
    const t = new Date(`${d}T00:00:00Z`);
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  };
  const base = { constraintDate: null, finishDate: "2026-12-05" };
  it("sets SNET on entry tasks and lets logic carry driven tasks", () => {
    const updates = planShift(
      [
        {
          id: 1,
          schedulingMode: "auto",
          constraintType: "asap",
          startDate: "2026-12-01",
          ...base,
        },
        {
          id: 2,
          schedulingMode: "auto",
          constraintType: "asap",
          startDate: "2026-12-03",
          ...base,
        },
      ],
      [{ predecessorId: 1, successorId: 2 }],
      3,
      add
    );
    expect(updates).toEqual([
      {
        id: 1,
        set: { constraintType: "snet", constraintDate: "2026-12-04" },
        expectedStart: "2026-12-04",
      },
      { id: 2, set: {}, expectedStart: "2026-12-06" },
    ]);
  });
  it("shifts manual dates, SNET dates and dated constraints", () => {
    const updates = planShift(
      [
        {
          id: 1,
          schedulingMode: "manual",
          constraintType: "asap",
          startDate: "2026-12-01",
          constraintDate: null,
          finishDate: "2026-12-02",
        },
        {
          id: 2,
          schedulingMode: "auto",
          constraintType: "snet",
          startDate: "2026-12-10",
          constraintDate: "2026-12-08",
          finishDate: null,
        },
        {
          id: 3,
          schedulingMode: "auto",
          constraintType: "mso",
          startDate: "2026-12-15",
          constraintDate: "2026-12-15",
          finishDate: null,
        },
      ],
      [],
      -2,
      add
    );
    expect(updates.map(u => u.set)).toEqual([
      { startDate: "2026-11-29", finishDate: "2026-11-30" },
      { constraintDate: "2026-12-08" },
      { constraintDate: "2026-12-13" },
    ]);
  });
  it("does nothing for a zero shift", () => {
    expect(
      planShift(
        [
          {
            id: 1,
            schedulingMode: "auto",
            constraintType: "asap",
            startDate: "2026-12-01",
            ...base,
          },
        ],
        [],
        0,
        add
      )
    ).toEqual([]);
  });
});

describe("mergeAssignments", () => {
  const current = [
    { userId: 9, jobRoleId: null, equipmentId: null, allocationPct: 100 },
    { userId: null, jobRoleId: null, equipmentId: 3, allocationPct: 100 },
  ];
  it("adds without duplicating and updates allocation on repeats", () => {
    expect(
      mergeAssignments(
        current,
        [
          { userId: 9, allocationPct: 50 },
          { jobRoleId: 2, allocationPct: 400 },
        ],
        "add"
      )
    ).toEqual([
      { userId: 9, jobRoleId: null, equipmentId: null, allocationPct: 50 },
      { userId: null, jobRoleId: null, equipmentId: 3, allocationPct: 100 },
      {
        userId: null,
        jobRoleId: 2,
        equipmentId: null,
        companyId: null,
        crewId: null,
        allocationPct: 400,
      },
    ]);
  });
  it("adds a company once, beside the crew already on the task", () => {
    const once = mergeAssignments(current, [{ companyId: 7 }], "add");
    expect(once).toHaveLength(3);
    expect(once[2]).toEqual({
      userId: null,
      jobRoleId: null,
      equipmentId: null,
      companyId: 7,
      crewId: null,
      allocationPct: 100,
    });
    expect(mergeAssignments(once, [{ companyId: 7 }], "add")).toHaveLength(3);
    expect(mergeAssignments(once, [{ companyId: 8 }], "add")).toHaveLength(4);
  });
  it("removes a company without touching a person or equipment", () =>
    expect(
      mergeAssignments(
        mergeAssignments(current, [{ companyId: 7 }], "add"),
        [{ companyId: 7 }],
        "remove"
      )
    ).toEqual(current));
  it("removes matching resources only", () => {
    expect(mergeAssignments(current, [{ equipmentId: 3 }], "remove")).toEqual([
      current[0],
    ]);
  });
  it("replaces and de-duplicates", () => {
    expect(
      mergeAssignments(current, [{ userId: 4 }, { userId: 4 }], "replace")
    ).toEqual([
      {
        userId: 4,
        jobRoleId: null,
        equipmentId: null,
        companyId: null,
        crewId: null,
        allocationPct: 100,
      },
    ]);
  });
  it("adds a crew once, as its own line, and removes it again", () => {
    const once = mergeAssignments(
      current,
      [{ crewId: 5, allocationPct: 50 }],
      "add"
    );
    expect(once).toHaveLength(3);
    expect(once[2]).toEqual({
      userId: null,
      jobRoleId: null,
      equipmentId: null,
      companyId: null,
      crewId: 5,
      allocationPct: 50,
    });
    expect(mergeAssignments(once, [{ crewId: 5 }], "add")).toHaveLength(3);
    expect(mergeAssignments(once, [{ crewId: 6 }], "add")).toHaveLength(4);
    expect(mergeAssignments(once, [{ crewId: 5 }], "remove")).toEqual(current);
  });
});

describe("indent, outdent and reorder", () => {
  /** Make the moves the way the server does, so the test reads the resulting outline. */
  const apply = (
    from: WbsNode[],
    moves: ReturnType<typeof structureMoves>
  ): WbsNode[] =>
    moves.reduce((tree, m) => {
      const plan = planMove(tree, m.ids, m.parentId, m.beforeId);
      if (!plan.ok) throw new Error(plan.error);
      const order = new Map(plan.order.map((id, i) => [id, i * 10]));
      return tree.map(n => ({
        ...n,
        parentId: plan.moved.includes(n.id) ? plan.parentId : n.parentId,
        sortOrder: order.get(n.id) ?? n.sortOrder,
      }));
    }, from);
  const outline = (tree: WbsNode[]) => {
    const parent = new Map(tree.map(n => [n.id, n.parentId]));
    return wbsOrder(tree).map(id => `${parent.get(id) ?? "-"}/${id}`);
  };
  const flat: WbsNode[] = [1, 2, 3, 4, 5].map((id, i) => ({
    id,
    parentId: null,
    sortOrder: i * 10,
  }));

  it("indents neighbouring rows together under the row above them", () => {
    const moves = structureMoves(flat, [2, 3], "indent");
    expect(moves).toEqual([{ ids: [2, 3], parentId: 1, beforeId: null }]);
    expect(outline(apply(flat, moves))).toEqual([
      "-/1",
      "1/2",
      "1/3",
      "-/4",
      "-/5",
    ]);
  });
  it("handles rows picked apart from each other, each under its own neighbour", () => {
    expect(
      outline(apply(flat, structureMoves(flat, [2, 5], "indent")))
    ).toEqual(["-/1", "1/2", "-/3", "-/4", "4/5"]);
  });
  it("outdents a selection in order, right after its parent", () => {
    expect(
      outline(apply(nodes, structureMoves(nodes, [5, 6], "outdent")))
    ).toEqual(["-/1", "1/2", "1/3", "-/4", "-/5", "-/6", "-/7"]);
  });
  it("moves a selection up and down one place", () => {
    const up = apply(flat, structureMoves(flat, [3, 4], "up"));
    expect(outline(up)).toEqual(["-/1", "-/3", "-/4", "-/2", "-/5"]);
    const down = apply(flat, structureMoves(flat, [3, 4], "down"));
    expect(outline(down)).toEqual(["-/1", "-/2", "-/5", "-/3", "-/4"]);
  });
  it("indents under the row shown above when the list is filtered", () => {
    expect(
      structureMoves(flat, [4], "indent", id => [1, 4].includes(id))
    ).toEqual([{ ids: [4], parentId: 1, beforeId: null }]);
  });
  it("puts every row back for undo", () => {
    for (const [ids, action] of [
      [[2, 3], "indent"],
      [[2, 5], "indent"],
      [[3, 4], "up"],
      [[2, 4], "down"],
    ] as const) {
      const after = apply(flat, structureMoves(flat, ids, action));
      expect(outline(apply(after, restoreMoves(flat, ids)))).toEqual(
        outline(flat)
      );
    }
    const out = apply(nodes, structureMoves(nodes, [5, 6], "outdent"));
    expect(outline(apply(out, restoreMoves(nodes, [5, 6])))).toEqual(
      outline(nodes)
    );
  });
  it("says why a row cannot move", () => {
    const named = flat.map(n => ({ ...n, name: `Task ${n.id}` }));
    expect(structureMoves(flat, [1], "indent")).toEqual([]);
    expect(structureBlock(named, [1], "indent")).toMatch(/no row above/);
    expect(structureBlock(named, [1], "outdent")).toMatch(/top level/);
  });
});
