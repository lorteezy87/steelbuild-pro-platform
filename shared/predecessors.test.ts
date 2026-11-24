import { describe, expect, it } from "vitest";
import {
  formatPredecessors,
  parsePredecessors,
  steelPackage,
} from "./predecessors";

const ids: Record<string, number> = {
  "1": 10,
  "1.1": 11,
  "1.2": 12,
  "3.1": 31,
  "3.4": 34,
};
const wbs = (code: string) => ids[code] ?? null;
const back = (id: number) =>
  Object.entries(ids).find(([, v]) => v === id)?.[0] ?? null;

describe("predecessors as text", () => {
  it("reads WBS numbers with optional type and lag", () => {
    expect(parsePredecessors("1.2, 3.1SS+2; 3.4 ff -1d", wbs, 99)).toEqual({
      errors: [],
      preds: [
        { predecessorId: 12, type: "FS", lagDays: 0 },
        { predecessorId: 31, type: "SS", lagDays: 2 },
        { predecessorId: 34, type: "FF", lagDays: -1 },
      ],
    });
    expect(parsePredecessors("1.2+3, 1.2", wbs, 99).preds).toEqual([
      { predecessorId: 12, type: "FS", lagDays: 3 },
    ]); // a repeat is ignored
    expect(parsePredecessors("  ", wbs, 99)).toEqual({ preds: [], errors: [] }); // empty clears all links
  });
  it("names each problem and keeps the good entries", () => {
    const r = parsePredecessors(
      "1.2, 9.9, 1.1, 1, abc, 3.1XX",
      wbs,
      11,
      id => id === 10
    );
    expect(r.preds.map(p => p.predecessorId)).toEqual([12]);
    expect(r.errors).toEqual([
      "There is no task 9.9.",
      "Task 1.1 cannot follow itself.",
      "1 is a summary row. Link the tasks under it.",
      '"abc" is not a link. Write the WBS number, then the type and lag if needed, like 3.1SS+2.',
      '"3.1XX" is not a link. Write the WBS number, then the type and lag if needed, like 3.1SS+2.',
    ]);
  });
  it("writes links back the same way, in WBS order, and round-trips", () => {
    const links = [
      { predecessorId: 34, type: "FF", lagDays: -1 },
      { predecessorId: 12, type: "FS", lagDays: 0 },
      { predecessorId: 31, type: "SS", lagDays: 2 },
      { predecessorId: 777, type: "FS", lagDays: 0 },
      { predecessorId: 11, type: "FS", lagDays: 3 },
    ];
    const out = formatPredecessors(links, back);
    expect(out).toEqual({
      text: "1.1FS+3, 1.2, 3.1SS+2, 3.4FF-1",
      external: 1,
    });
    expect(parsePredecessors(out.text, wbs, 99).preds).toHaveLength(4);
    expect(formatPredecessors([], back)).toEqual({ text: "", external: 0 });
  });
});

describe("steel package template", () => {
  it("builds one sequence from detailing to punch with every link pointing at a real task", () => {
    const p = steelPackage({ seq: "Seq 3", area: "Stair 2" });
    expect(p.summary).toBe("Seq 3 – Stair 2");
    expect(p.tasks.map(t => t.key)).toEqual([
      "det",
      "ofa",
      "rev",
      "bfa",
      "scrub",
      "rff",
      "mat",
      "fab",
      "del",
      "ere",
      "bolt",
      "punch",
    ]);
    expect(p.tasks.find(t => t.key === "ere")).toEqual({
      key: "ere",
      name: "Erection Seq 3",
      kind: "task",
      durationDays: 10,
    });
    expect(
      p.tasks
        .filter(t => t.kind === "milestone")
        .every(t => t.durationDays === 0)
    ).toBe(true);
    const keys = new Set(p.tasks.map(t => t.key));
    expect(
      p.links.every(l => keys.has(l.from) && keys.has(l.to) && l.from !== l.to)
    ).toBe(true);
    // Fabrication waits on both the release and the material; erection is gated by site readiness.
    expect(
      p.links
        .filter(l => l.to === "fab")
        .map(l => l.from)
        .sort()
    ).toEqual(["mat", "rff"]);
    expect(p.siteRecord).toEqual({
      ref: "Site ready Seq 3 (anchor bolts, footings/slab, access, laydown)",
      gates: "ere",
    });
  });
  it("adds the joist and deck chain when asked", () => {
    const p = steelPackage({ seq: "", joists: true });
    expect(p.summary).toBe("Seq 1");
    expect(p.tasks).toHaveLength(18);
    expect(
      p.links
        .filter(l => l.to === "punch")
        .map(l => l.from)
        .sort()
    ).toEqual(["bolt", "deck"]);
    expect(p.links.find(l => l.from === "jd" && l.to === "jset")).toBeTruthy();
  });
});
