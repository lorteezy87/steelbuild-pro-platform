// Plan §15: the Components found list groups every callout the reader identified, with what happened to it.
import { describe, expect, it } from "vitest";
import { componentsFound } from "./componentsFound";
import { pc, rec, sheetOf } from "./fixtures";
import { withTypical } from "./autoBuild";

describe("components found", () => {
  it("groups members, typical copies, columns, other views and unplaced labels per current sheet", () => {
    const sheets = [
      sheetOf(1, "501E102", [{ n: 0, state: "issued", pdf: true }]),
      sheetOf(2, "501E101", [{ n: 0, state: "issued", pdf: true }]),
    ];
    const src = {
      ...pc("p1", "501FR102", "HSS8X6X1/4", 15),
      desc: "CANOPY FRAME",
    };
    const pcs = withTypical(
      [
        src,
        pc("p2", "", "L4X4X1/2", 3),
        { ...pc("p3", "B9", "W8X10", 10), st: "no" as const },
      ],
      [
        {
          a: [0, 50, 154, 50],
          size: "HSS8X6X1/4",
          k: "beam",
          len: 15,
          like: "501FR102",
          mark: "501FR102",
          desc: "CANOPY FRAME",
        },
      ],
      "2026-11-08T00:00:00.000Z"
    );
    const recs = [
      rec(1, 0, pcs, {
        cols: [
          { mark: "501CL101", size: "HSS10X10X1/2", x: 1, y: 1 },
          { mark: "501CL101", size: "HSS10X10X1/2", x: 9, y: 1 },
        ],
        aside: [{ label: "HSS8X6X1/4", mark: "501FR102", view: "SECTION A" }],
        left: [
          {
            label: "PL1/2X6",
            k: "beam",
            mark: "",
            x: 0,
            y: 0,
            note: "no line found",
            desc: "CAP PL",
          },
        ],
      }),
      rec(2, 0, []),
    ];
    const out = componentsFound(sheets, recs);
    expect(out.map(s => s.sheet)).toEqual(["501E101", "501E102"]);
    const e102 = out[1];
    expect(e102.counts).toEqual({
      member: 2,
      typical: 1,
      rejected: 1,
      column: 2,
      other: 1,
      unplaced: 1,
    });
    expect(
      e102.rows.map(r => [r.status, r.mark, r.size, r.desc, r.n, r.detail])
    ).toEqual([
      ["member", "", "L4X4X1/2", "", 1, ""],
      ["member", "501FR102", "HSS8X6X1/4", "CANOPY FRAME", 1, ""],
      ["typical", "501FR102", "HSS8X6X1/4", "CANOPY FRAME", 1, ""],
      ["column", "501CL101", "HSS10X10X1/2", "", 2, ""],
      ["other", "501FR102", "HSS8X6X1/4", "", 1, "SECTION A"],
      ["unplaced", "", "PL1/2X6", "CAP PL", 1, "no line found"],
      ["rejected", "B9", "W8X10", "", 1, ""],
    ]);
  });
  it("lists only the current revision's reads", () => {
    const sheets = [
      sheetOf(1, "E1", [
        { n: 2, state: "issued", pdf: true },
        { n: 1, state: "superseded", pdf: true },
      ]),
    ];
    const out = componentsFound(sheets, [
      rec(1, 1, [pc("p1", "OLD", "W8X10", 10)]),
      rec(1, 2, [pc("p1", "NEW", "W8X10", 10)]),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].rev).toBe(2);
    expect(out[0].rows.map(r => r.mark)).toEqual(["NEW"]);
  });
});
