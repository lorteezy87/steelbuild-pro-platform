import { describe, expect, it } from "vitest";
import type { Mark } from "./marks";
import { csvRows, filterRows, markRow, sortRows, totals } from "./markTable";

const at = { W: 1000, H: 1000, fpu: 0.1 };
const row = (over: Partial<Mark>, page: typeof at | null = at) =>
  markRow(
    {
      id: 1,
      kind: "cloud",
      label: null,
      note: null,
      status: "open",
      rev: 0,
      page: 1,
      createdBy: 7,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      points: [
        [0, 0],
        [0.1, 0],
      ],
      ...over,
    } as Mark,
    page,
    () => "Pat",
    () => "Dec 1"
  );
const rows = [
  row({ id: 1, label: "N10", note: "Check weld", status: "accepted" }),
  row({ id: 2, label: "N2", note: "Move clip" }),
  row({ id: 3, kind: "length" }),
  row({
    id: 4,
    kind: "length",
    points: [
      [0, 0],
      [0.1, 0],
      [0.1, 0.2],
    ],
  }),
];

describe("markup table", () => {
  it("reads and totals measurements, running lengths included", () => {
    expect(rows[2].measure).toBe("10'-0\"");
    expect(rows[3].measure).toBe("30'-0\"");
    expect(totals(rows)).toBe("Length 40'-0\"");
  });
  it("doesn't guess at a page it hasn't seen", () => {
    expect(row({ kind: "length" }, null)).toMatchObject({
      measure: null,
      amount: null,
    });
  });
  it("searches every word and filters by status and type", () => {
    const f = { q: "", status: "", type: "" };
    expect(filterRows(rows, { ...f, q: "weld pat" })).toEqual([rows[0]]);
    expect(filterRows(rows, { ...f, status: "accepted" })).toEqual([rows[0]]);
    expect(filterRows(rows, { ...f, type: "length" })).toHaveLength(2);
  });
  it("sorts N2 before N10, with unnumbered markups last", () => {
    const ids = sortRows(rows, "label", false).map(r => r.mark.id);
    expect(ids).toEqual([2, 1, 3, 4]);
    expect(sortRows(rows, "measure", true)[0].mark.id).toBe(4);
  });
  it("exports what it shows", () => {
    expect(csvRows(rows.slice(0, 1), "S-101")[1].slice(0, 5)).toEqual([
      "S-101",
      "N10",
      "Cloud",
      "Accepted",
      "Check weld",
    ]);
  });
});
