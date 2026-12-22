import { describe, expect, it } from "vitest";
import {
  EMPTY,
  applyStep,
  record,
  redo,
  undo,
  type History,
  type Step,
} from "./history";
import type { Mark } from "./marks";

const mark = (id: number) =>
  ({
    id,
    kind: "rect",
    points: [
      [0.1, 0.1],
      [0.2, 0.2],
    ],
    color: "#E8590C",
    note: null,
    status: "open",
    statusBy: null,
  }) as unknown as Mark;

/** A tiny viewer: runs steps against a list, remembering what was removed. */
function bench(start: Mark[]) {
  let marks = start,
    h: History = EMPTY;
  const gone = new Map<number, Mark>(),
    ids = new Map<number, number>(),
    ctx = { idOf: (id: number) => ids.get(id) ?? id, gone, me: 7 };
  const run = (s: Step) => {
    for (const id of s.remove ?? []) {
      const m = marks.find(x => x.id === ctx.idOf(id));
      if (m) gone.set(m.id, m);
    }
    marks = applyStep(marks, s, ctx);
  };
  const replay = (r: { h: History; step: Step } | null) => {
    if (!r) return;
    h = r.h;
    run(r.step);
  };
  return {
    do(step: Step, key?: string, at = 0) {
      h = record(h, { step, key, at });
      run(step);
    },
    undo: () => replay(undo(h)),
    redo: () => replay(redo(h)),
    saved(temp: number, real: number) {
      ids.set(temp, real);
      marks = marks.map(m => (m.id === temp ? { ...m, id: real } : m));
    },
    marks: () => marks,
  };
}

describe("undo and redo", () => {
  it("walks an add, a change and a delete back and forward to the same markup", () => {
    const b = bench([]);
    b.do({ add: [mark(-1)] });
    b.saved(-1, 40);
    b.do({
      update: [{ id: -1, before: { note: null }, after: { note: "Weld" } }],
    });
    b.do({ remove: [40] });
    expect(b.marks()).toEqual([]);
    b.undo();
    expect(b.marks()).toMatchObject([{ id: 40, note: "Weld" }]);
    b.undo();
    b.undo();
    expect(b.marks()).toEqual([]);
    b.redo();
    b.redo();
    expect(b.marks()).toMatchObject([{ id: 40, note: "Weld" }]);
    b.redo();
    expect(b.marks()).toEqual([]);
  });

  it("undoes a run of nudges in one go, but not two separate ones", () => {
    const b = bench([mark(1)]);
    const nudge = (from: number, to: number, at: number) =>
      b.do(
        {
          update: [
            {
              id: 1,
              before: { points: [[from, 0]] },
              after: { points: [[to, 0]] },
            },
          ],
        },
        "nudge",
        at
      );
    nudge(0, 1, 0);
    nudge(1, 2, 100);
    nudge(2, 3, 200);
    nudge(3, 4, 5000);
    b.undo();
    expect(b.marks()[0].points).toEqual([[3, 0]]);
    b.undo();
    expect(b.marks()[0].points).toEqual([[0, 0]]);
  });

  it("forgets what was undone once something new is done", () => {
    const b = bench([mark(1)]);
    b.do({ remove: [1] });
    b.undo();
    b.do({
      update: [
        { id: 1, before: { color: "#E8590C" }, after: { color: "#000000" } },
      ],
    });
    b.redo();
    expect(b.marks()).toMatchObject([{ id: 1, color: "#000000" }]);
  });

  it("shows who set a status without waiting for the server", () => {
    const b = bench([mark(1)]);
    b.do({
      update: [
        { id: 1, before: { status: "open" }, after: { status: "accepted" } },
      ],
    });
    expect(b.marks()[0]).toMatchObject({ status: "accepted", statusBy: 7 });
    b.undo();
    expect(b.marks()[0]).toMatchObject({ status: "open", statusBy: null });
  });
});
