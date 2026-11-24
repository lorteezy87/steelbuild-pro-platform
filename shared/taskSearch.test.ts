import { describe, expect, it } from "vitest";
import {
  compareWbs,
  dependencyCandidates,
  filterTaskSearch,
} from "./taskSearch";

const t = (
  id: number,
  wbs: string,
  projectId = 7,
  isSummary = false,
  name = `Task ${id}`
) => ({
  id,
  wbs,
  projectId,
  isSummary,
  name,
  projectCode: projectId === 7 ? "J-7" : "J-9",
});

describe("compareWbs", () => {
  it("orders WBS numbers naturally", () => {
    const list = ["2", "1.10", "1.2", "1", "1.2.1", "10"];
    expect([...list].sort(compareWbs)).toEqual([
      "1",
      "1.2",
      "1.2.1",
      "1.10",
      "2",
      "10",
    ]);
  });
});

describe("dependencyCandidates", () => {
  const rows = [
    t(5, "1.10"),
    t(1, "1.1"),
    t(2, "1.2"),
    t(3, "1", 7, true),
    t(4, "1.3"),
    t(90, "1.1", 9),
    t(91, "2", 9),
  ];
  it("offers only tasks from the task's own job", () => {
    const out = dependencyCandidates(rows, { id: 1, projectId: 7 }, []);
    expect(out.every(r => r.projectId === 7)).toBe(true);
    expect(out.map(r => r.id)).not.toContain(90);
    expect(out.map(r => r.id)).not.toContain(91);
  });
  it("excludes the task itself, summary rows and already-linked tasks, sorted by WBS", () => {
    const out = dependencyCandidates(rows, { id: 1, projectId: 7 }, [4]);
    expect(out.map(r => r.wbs)).toEqual(["1.2", "1.10"]);
  });
});

describe("filterTaskSearch", () => {
  const rows = [
    t(1, "1.1", 7, false, "Set columns"),
    t(2, "2.1", 7, false, "Deck"),
    t(3, "2", 7, true, "Level 2"),
  ];
  it("matches name, job code or WBS prefix", () => {
    expect(filterTaskSearch(rows, "colu", true, 50).map(r => r.id)).toEqual([
      1,
    ]);
    expect(filterTaskSearch(rows, "2.", true, 50).map(r => r.id)).toEqual([2]);
    expect(filterTaskSearch(rows, "j-7", true, 50).map(r => r.id)).toEqual([
      1, 2,
    ]);
  });
  it("drops summaries for leaf-only searches and applies the cap", () => {
    expect(filterTaskSearch(rows, "", false, 50)).toHaveLength(3);
    expect(filterTaskSearch(rows, "", true, 50)).toHaveLength(2);
    expect(filterTaskSearch(rows, "", false, 1)).toHaveLength(1);
  });
});
