import { describe, expect, it } from "vitest";
import { VIEW_LISTS } from "./prefs";
import {
  applyView,
  builtInView,
  filterRows,
  groupRows,
  normalizeView,
  sortRows,
  viewConfigSchema,
  viewFingerprint,
  VIEW_COLUMNS,
  VIEW_FILTER_KEYS,
} from "./views";

describe("saved view schemas", () => {
  it.each(VIEW_LISTS)("validates built-in %s view", list => {
    expect(viewConfigSchema(list).safeParse(builtInView(list)).success).toBe(
      true
    );
    expect(VIEW_COLUMNS[list].length).toBeGreaterThan(0);
    expect(VIEW_FILTER_KEYS[list].length).toBeGreaterThan(0);
  });
  it.each(VIEW_LISTS)(
    "rejects unknown columns and cross-list filters in %s",
    list => {
      expect(
        viewConfigSchema(list).safeParse({
          ...builtInView(list),
          columns: ["deleted_column"],
        }).success
      ).toBe(false);
      expect(
        viewConfigSchema(list).safeParse({
          ...builtInView(list),
          filters: { unknown: "x" },
        }).success
      ).toBe(false);
      expect(
        viewConfigSchema(list).safeParse({ ...builtInView(list), columns: [] })
          .success
      ).toBe(false);
      expect(
        viewConfigSchema(list).safeParse({
          ...builtInView(list),
          columns: [VIEW_COLUMNS[list][0].id, VIEW_COLUMNS[list][0].id],
        }).success
      ).toBe(false);
    }
  );
  it("validates filter types and bounded names/search/IDs/columns", () => {
    const schema = viewConfigSchema("jobs"),
      base = builtInView("jobs");
    for (const filters of [
      { states: ["made_up"] },
      { states: "active" },
      { search: "x".repeat(301) },
      { workspace: "-4" },
      { workspace: 3 },
    ])
      expect(schema.safeParse({ ...base, filters }).success).toBe(false);
    expect(
      schema.safeParse({ ...base, columns: Array(33).fill("name") }).success
    ).toBe(false);
    expect(
      viewConfigSchema("timesheet").safeParse({
        ...builtInView("timesheet"),
        filters: { jobFilter: "4" },
      }).success
    ).toBe(true);
    expect(
      viewConfigSchema("drawings").safeParse({
        ...builtInView("drawings"),
        filters: { pendingOnly: "yes" },
      }).success
    ).toBe(false);
  });
  it("only allows declared sort and grouping fields", () => {
    expect(
      viewConfigSchema("tasks").safeParse({
        ...builtInView("tasks"),
        sort: { field: "assignments", dir: "asc" },
      }).success
    ).toBe(false);
    expect(
      viewConfigSchema("timesheet").safeParse({
        ...builtInView("timesheet"),
        sort: { field: "mon", dir: "asc" },
      }).success
    ).toBe(false);
    expect(
      viewConfigSchema("deliveries").safeParse({
        ...builtInView("deliveries"),
        sort: { field: "tons", dir: "sideways" },
      }).success
    ).toBe(false);
    expect(
      viewConfigSchema("jobs").safeParse({
        ...builtInView("jobs"),
        groupBy: "deadline",
      }).success
    ).toBe(false);
    expect(
      viewConfigSchema("drawings").safeParse({
        ...builtInView("drawings"),
        groupBy: "set",
      }).success
    ).toBe(true);
  });
});
describe("historical view tolerance", () => {
  it.each(VIEW_LISTS)(
    "drops unknown and invalid leaves in %s without losing known columns",
    list => {
      const c = normalizeView(list, {
        columns: [
          "obsolete",
          VIEW_COLUMNS[list][0].id,
          VIEW_COLUMNS[list][0].id,
        ],
        filters: { search: 23, unexpected: { deep: true } },
        sort: { field: "deleted", dir: "up" },
        groupBy: "gone",
      });
      expect(c.columns).toEqual([VIEW_COLUMNS[list][0].id]);
      expect(c.filters.unexpected).toBeUndefined();
      expect(c.sort).toBeUndefined();
      expect(c.groupBy).toBeUndefined();
    }
  );
  it.each([
    null,
    undefined,
    123,
    "bad",
    [],
    { columns: ["deleted"], filters: null },
  ])("never throws for corrupt JSON %j", raw => {
    const c = normalizeView("jobs", raw);
    expect(c.columns).toEqual(builtInView("jobs").columns);
    expect(c.filters.states).toEqual(["active", "draft", "on_hold"]);
  });
  it("preserves valid filters while ignoring stale filters", () => {
    expect(
      normalizeView("deliveries", {
        filters: { sequence: "12", risk: "late", search: "load", old: "x" },
      }).filters
    ).toEqual({ sequence: "12", risk: "late", search: "load" });
  });
  it("fingerprints ignore object key order, but detect column order, filters and sort", () => {
    const a = builtInView("jobs"),
      b = {
        ...a,
        filters: {
          search: "",
          workspace: null,
          states: ["active", "draft", "on_hold"],
        },
      };
    expect(viewFingerprint("jobs", a)).toBe(viewFingerprint("jobs", b));
    expect(viewFingerprint("jobs", a)).not.toBe(
      viewFingerprint("jobs", { ...a, columns: [...a.columns].reverse() })
    );
    expect(viewFingerprint("jobs", a)).not.toBe(
      viewFingerprint("jobs", {
        ...a,
        filters: { ...a.filters, search: "abc" },
      })
    );
    expect(viewFingerprint("jobs", a)).not.toBe(
      viewFingerprint("jobs", { ...a, sort: { field: "name", dir: "desc" } })
    );
  });
});
describe("pure Jobs apply helpers", () => {
  const jobs = [
    { id: 1, code: "J10", name: "Tower", state: "active", workspaceId: 2 },
    { id: 2, code: "J2", name: "Bridge", state: "active", workspaceId: 2 },
    { id: 3, code: "J1", name: "Office", state: "completed", workspaceId: 1 },
    { id: 4, code: "J3", name: "Tower annex", state: "draft", workspaceId: 2 },
  ];
  it("filters known keys, with empty state selections showing no jobs", () => {
    expect(
      filterRows("jobs", jobs, {
        states: ["active"],
        workspace: "2",
        stale: true,
      }).map(x => x.id)
    ).toEqual([1, 2]);
    expect(filterRows("jobs", jobs, { states: [] })).toEqual([]);
    expect(
      filterRows("jobs", jobs, { search: "tower" }).map(x => x.id)
    ).toEqual([1, 4]);
  });
  it("sorts naturally, groups with counts, and does not mutate input", () => {
    const groups = applyView("jobs", jobs, {
      ...builtInView("jobs"),
      sort: { field: "code", dir: "asc" },
      groupBy: "state",
    });
    expect(groups.map(g => [g.label, g.count])).toEqual([
      ["active", 2],
      ["draft", 1],
    ]);
    expect(groups[0].rows.map(j => j.code)).toEqual(["J2", "J10"]);
    expect(jobs[0].id).toBe(1);
  });
});
describe("pure Deliveries and Timesheet apply helpers", () => {
  const loads = [
    {
      id: 1,
      loadNumber: "L10",
      sequenceTaskId: 7,
      risk: "late",
      fabricatorName: "A",
      tons: 5,
    },
    {
      id: 2,
      loadNumber: "L2",
      sequenceTaskId: 7,
      risk: "late",
      fabricatorName: "B",
      tons: 10,
    },
    {
      id: 3,
      loadNumber: "L1",
      sequenceTaskId: null,
      risk: "ok",
      fabricatorName: "A",
      tons: 20,
    },
    {
      id: 4,
      loadNumber: "L3",
      sequenceTaskId: 7,
      risk: "late",
      fabricatorName: "A",
      tons: 8,
    },
  ];
  it("filters risk/sequence and groups sorted loads", () => {
    const groups = applyView("deliveries", loads, {
      ...builtInView("deliveries"),
      filters: { sequence: "7", risk: "late" },
      sort: { field: "tons", dir: "desc" },
      groupBy: "fabricatorName",
    });
    expect(groups.map(g => [g.label, g.count])).toEqual([
      ["B", 1],
      ["A", 2],
    ]);
    expect(groups[1].rows.map(x => x.id)).toEqual([4, 1]);
    expect(
      filterRows("deliveries", loads, { sequence: "none" }).map(x => x.id)
    ).toEqual([3]);
    expect(loads.map(x => x.id)).toEqual([1, 2, 3, 4]);
  });
  it("ignores stale sort/filter/group keys during application", () => {
    expect(
      applyView("deliveries", loads, {
        columns: ["obsolete"],
        filters: { obsolete: "x" },
        sort: { field: "obsolete", dir: "asc" },
        groupBy: "obsolete",
      })[0].count
    ).toBe(4);
  });
  it("supports computed aliases, stable equal sorts, and null group values", () => {
    const get = (r: (typeof loads)[number], field: string) =>
      field === "sequence"
        ? r.sequenceTaskId == null
          ? null
          : "Sequence 7"
        : (r as Record<string, unknown>)[field];
    expect(
      groupRows(loads, "sequence", get).map(g => [g.label, g.count])
    ).toEqual([
      ["Sequence 7", 3],
      ["Unassigned", 1],
    ]);
    expect(
      sortRows(loads, { field: "risk", dir: "asc" })
        .filter(r => r.risk === "late")
        .map(r => r.id)
    ).toEqual([1, 2, 4]);
  });
  it("Timesheet projection does not alter hours or remove hidden rows from source", () => {
    const rows = [
      { projectId: 1, hours: [2, 4] },
      { projectId: 2, hours: [8, 0] },
    ];
    const shown = filterRows("timesheet", rows, { jobFilter: "2" });
    expect(shown).toEqual([rows[1]]);
    expect(rows).toHaveLength(2);
    expect(rows[0].hours).toEqual([2, 4]);
  });
});
