// Auto builder (plan §14): view titles, per-view top of steel, match lines, finish grade, joining plans, sheet roles and
// typical members. Synthetic drawings at 1/8" = 1'-0" on a 17x11 page (18 page units per foot), modelled on the TSMC
// walkway canopy sheets: plans without grid bubbles, split into parts joined by dashed match lines.
import { describe, expect, it } from "vitest";
import { roleOfTitle } from "@shared/autoModel";
import type { PageText, Seg } from "../drawings/pdf";
import {
  analyzePage,
  assemble,
  isTypical,
  rereadDecision,
  typicalMembers,
  viewTitles,
  withTypical,
  type PageGeo,
} from "./autoBuild";
import { MD, type Piece } from "./domain";
import { project, rec, sheetOf } from "./fixtures";
import { MS } from "./space";
import { buildWorkspaceCatalog } from "./workspaceModel";

const PPF = 18,
  W = 2448,
  H = 1584;
const T = (
  s: string,
  x: number,
  y: number,
  h = 6,
  rot = 0,
  w = s.length * h * 0.6
): PageText => ({ s, x, y, h, rot, w });
const seg = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  wt = 1.2,
  dashed = 0
): Seg => [x0, y0, x1, y1, wt, dashed, "#000"];
/** body notes so the median text height is the small note size */
const body = (n = 8) =>
  Array.from({ length: n }, (_, i) => T("NOTE " + (i + 1), 100, 1200 + i * 10));
const pc = (
  id: string,
  a: [number, number, number, number],
  size: string,
  extra: Partial<Piece> = {}
): Piece => ({
  id,
  k: "beam",
  mark: "",
  size,
  a,
  len: Math.hypot(a[2] - a[0], a[3] - a[1]) / PPF,
  ends: [[], []],
  via: "",
  st: "auto",
  ...extra,
});
/** framing points of a canopy plan: three 15 ft frames across a 30 ft plan, from x0 */
const framePts = (x0: number) =>
  [0, 270, 540].flatMap(dx => [
    [x0 + dx, 300],
    [x0 + dx, 570],
  ]) as [number, number][];

/** One canopy plan part: title, T.O.S. note under it, a dashed match line at `mlX` with its label. */
function canopyPage(
  title: string,
  x0: number,
  mlX: number | null,
  extra: PageText[] = []
): PageGeo {
  const text = [
    T(title, x0 + 100, 640, 14),
    T("T.O.STEEL EL. 11'-8\"", x0 + 100, 662),
    ...body(),
    ...extra,
  ];
  const segs: Seg[] = [];
  if (mlX != null) {
    segs.push(seg(mlX, 280, mlX, 590, 0.5, 1));
    text.push(T("MATCH LINE A-A", mlX + 10, 590, 6, 90, 80));
  }
  return { w: W, h: H, text, segs } as unknown as PageGeo;
}

describe("view titles and roles", () => {
  it("finds large view titles, skipping key plans, notes and the title block", () => {
    const geo = {
      w: W,
      h: H,
      text: [
        T("EAST WALKWAY", 300, 640, 14),
        T("CANOPY PLAN", 300 + 14 * 0.6 * 12 + 20, 640, 14),
        T("KEY PLAN", 1500, 300, 14),
        T("SEE PLAN FOR NOTES", 300, 900, 14),
        T("CANOPY PLAN", W * 0.85, H * 0.8, 14), // title block
        ...body(),
      ],
      segs: [],
    };
    expect(viewTitles(geo).map(t => t.s)).toEqual(["EAST WALKWAY CANOPY PLAN"]);
  });
  it("sheet roles: canopy and walkway plans are plans, not stairs", () => {
    expect(
      [
        "EAST WALKWAY CANOPY PLAN",
        "WEST WALKWAY CANOPY PLAN",
        "STAIR 2 PLAN",
        "ISOMETRIC VIEW",
        "ELEVATIONS",
        "ANCHOR BOLT PLAN",
      ].map(t => roleOfTitle(t))
    ).toEqual([
      "plan",
      "plan",
      "stair",
      "isometric",
      "elevation",
      "foundation",
    ]);
  });
});

describe("analysing and joining plans", () => {
  const A = canopyPage("EAST CANOPY PLAN", 400, 950, [
      T("FINISH GRADE EL. 100'-0\"", 1400, 900),
    ]),
    B = canopyPage("WEST CANOPY PLAN", 300, 290),
    C = canopyPage("NORTH CANOPY PLAN", 300, null);
  const fa = analyzePage(A, {
      key: "a",
      sheet: "S101",
      title: "EAST CANOPY PLAN",
      ppf: PPF,
      pts: framePts(400),
    }),
    fb = analyzePage(B, {
      key: "b",
      sheet: "S102",
      title: "WEST CANOPY PLAN",
      ppf: PPF,
      pts: framePts(300),
    }),
    fc = analyzePage(C, {
      key: "c",
      sheet: "S103",
      title: "NORTH CANOPY PLAN",
      ppf: PPF,
      pts: framePts(300),
    });

  it("reads each plan view's top of steel, its match line and the finish grade", () => {
    expect(fa.role).toBe("plan");
    expect(fa.views.map(v => [v.title, v.kind, v.tos])).toEqual([
      ["EAST CANOPY PLAN", "plan", 11.6667],
    ]);
    expect(fa.lines.map(l => [l.tag, l.view, l.axis, l.at, l.mid])).toEqual([
      ["A", 0, "V", 950, 435],
    ]);
    expect(fb.lines.map(l => [l.tag, l.at])).toEqual([["A", 290]]);
    expect(fa.grade).toEqual([
      { v: 100, text: "FINISH GRADE EL. 100'-0\"", finish: true },
    ]);
  });

  it("joins the two parts at the match line; a plan joined to nothing is its own group", () => {
    const plan = assemble([fb, fc, fa], "2026-11-08T00:00:00.000Z");
    const view = (k: string) => plan.reads.find(r => r.key === k)!.views[0];
    expect(plan.groups).toBe(2);
    expect([view("a").g, view("a").dx, view("a").dy]).toEqual([0, 0, 0]);
    // B shifted so its match line (x 290) lands on A's (x 950): (950 - 290) / 18 ft
    expect(view("b").g).toBe(0);
    expect(view("b").dx).toBeCloseTo(660 / 18, 3);
    expect(view("b").dy).toBe(0);
    expect(view("b").via).toContain("match line A-A");
    expect(view("c").g).toBe(1);
    expect(plan.base).toBe(100);
  });

  it("does not join a match line drawn solid when a dashed one qualifies, and skips the sheet border", () => {
    const geo = canopyPage("EAST CANOPY PLAN", 400, 950);
    geo.segs.push(
      seg(960, 280, 960, 590, 1.2, 0),
      seg(10, 10, 10, H - 10, 2, 0)
    );
    const f = analyzePage(geo, {
      key: "a",
      sheet: "S101",
      title: "EAST CANOPY PLAN",
      ppf: PPF,
      pts: framePts(400),
    });
    expect(f.lines.map(l => l.at)).toEqual([950]);
  });
});

describe("typical members", () => {
  // frames: vertical 15 ft at x 400 (labeled), 670 and 940 (drawn only); edges: horizontal 30 ft at y 300 (labeled) and 570;
  // panel lines every 2 ft between the edges; one light line (not member weight).
  const dbl = (x0: number, y0: number, x1: number, y1: number): Seg[] =>
    x0 === x1
      ? [seg(x0 - 2, y0, x1 - 2, y1), seg(x0 + 2, y0, x1 + 2, y1)]
      : [seg(x0, y0 - 2, x1, y1 - 2), seg(x0, y0 + 2, x1, y1 + 2)];
  const segs: Seg[] = [
    ...dbl(400, 300, 400, 570),
    ...dbl(670, 300, 670, 570),
    ...dbl(940, 300, 940, 570),
    ...dbl(400, 300, 940, 300),
    ...dbl(400, 570, 940, 570),
    ...[326, 362, 398, 434, 470, 506, 542].map(y => seg(400, y, 940, y)),
    seg(805, 300, 805, 570, 0.5),
  ];
  const labeled = [
    pc("p1", [400, 300, 400, 570], "HSS8X6X1/4", { mark: "F1" }),
    pc("p2", [400, 300, 940, 300], "HSS10X6X1/4", { mark: "E1" }),
  ];
  const cols = framePts(400).map(([x, y]) => ({ x, y }));

  it("adds members drawn like a labeled one, not panel line work, light lines or unmatched lengths", () => {
    const adds = typicalMembers({ segs }, { ppf: PPF, pcs: labeled, cols });
    expect(adds.map(a => [a.a, a.size, a.like, a.len])).toEqual([
      [[670, 300, 670, 570], "HSS8X6X1/4", "F1", 15],
      [[940, 300, 940, 570], "HSS8X6X1/4", "F1", 15],
      [[400, 570, 940, 570], "HSS10X6X1/4", "E1", 30],
    ]);
  });

  it("real PDF line work: weld ticks, a stray short line and a short stroke on a frame do not change the result", () => {
    // PDF.js gives every stroke: ~18,000 per TSMC plan, most of them short. Ticks at 0.48 on the labeled members outnumber
    // the member lines; a 3.3 ft line at member weight 1.9 ft outside an edge member that already has its panel line inside;
    // a 3.3 ft stroke on a frame line listed first, so it must not be paired with the frame's double line.
    const ticks = [
      ...Array.from({ length: 30 }, (_, i) =>
        seg(400, 305 + i * 9, 400, 309 + i * 9, 0.48)
      ),
      ...Array.from({ length: 60 }, (_, i) =>
        seg(405 + i * 9, 300, 409 + i * 9, 300, 0.48)
      ),
    ];
    const noisy: Seg[] = [
      seg(668.5, 320, 668.5, 380),
      ...segs,
      ...ticks,
      seg(450, 604, 508, 604),
    ];
    const clean = typicalMembers({ segs }, { ppf: PPF, pcs: labeled, cols });
    expect(
      typicalMembers({ segs: noisy }, { ppf: PPF, pcs: labeled, cols })
    ).toEqual(clean);
    expect(clean).toHaveLength(3);
  });
  it("never re-adds a rejected piece's line, adds nothing on a second pass, and respects the piece cap", () => {
    const rejected = [
      ...labeled,
      pc("p3", [940, 300, 940, 570], "HSS8X6X1/4", { st: "no" }),
    ];
    const adds = typicalMembers({ segs }, { ppf: PPF, pcs: rejected, cols });
    expect(adds.map(a => a.a[0])).toEqual([670, 400]);
    const after = withTypical(rejected, adds, "2026-11-08T00:00:00.000Z");
    // plan §15: typical members copy the mark (and description) of the labeled member they are drawn like
    expect(after.slice(3).map(p => [p.id, p.st, p.mark, isTypical(p)])).toEqual(
      [
        ["t1", "auto", "F1", true],
        ["t2", "auto", "E1", true],
      ]
    );
    expect(after[3].note).toContain("mark copied");
    expect(typicalMembers({ segs }, { ppf: PPF, pcs: after, cols })).toEqual(
      []
    );
    expect(
      typicalMembers({ segs }, { ppf: PPF, pcs: labeled, cols }, 3)
    ).toHaveLength(1);
    expect(
      typicalMembers({ segs }, { ppf: PPF, pcs: labeled, cols }, 2)
    ).toEqual([]);
  });
  it("copies the source piece's description; an unmarked source gives an unmarked typical member", () => {
    const src = [
      pc("p1", [400, 300, 400, 570], "HSS8X6X1/4", {
        mark: "501FR102",
        desc: "CANOPY FRAME",
      }),
      pc("p2", [400, 300, 940, 300], "HSS10X6X1/4"),
    ];
    const adds = typicalMembers({ segs }, { ppf: PPF, pcs: src, cols });
    const out = withTypical(src, adds, "2026-11-08T00:00:00.000Z").slice(2);
    expect(out.map(p => [p.mark, p.desc ?? null, p.size])).toEqual([
      ["501FR102", "CANOPY FRAME", "HSS8X6X1/4"],
      ["501FR102", "CANOPY FRAME", "HSS8X6X1/4"],
      ["", null, "HSS10X6X1/4"],
    ]);
    expect(out[2].note).toContain("(typical, not labeled)");
  });
});

describe("reading older reads again (plan §15)", () => {
  const r = (key: string, v: number, st: string[]) => ({
    key,
    v,
    pcs: st.map(s => ({ st: s })),
  });
  it("re-reads only untouched reads from an older reader", () => {
    expect(rereadDecision([r("mr-1-2-1", 4, ["auto", "auto"])], [], 5)).toEqual(
      { again: true, keep: "" }
    );
    expect(rereadDecision([r("mr-1-2-1", 5, ["ok"])], [], 5)).toEqual({
      again: false,
      keep: "",
    });
    expect(rereadDecision([], [], 5)).toEqual({ again: false, keep: "" });
  });
  it("keeps a read with any hand-reviewed piece, or any verification/erection record on its pieces", () => {
    for (const st of ["ok", "edit", "add", "no"])
      expect(
        rereadDecision([r("mr-1-2-1", 4, ["auto", st])], [], 5).keep
      ).toMatch(/reviewed by hand/);
    const tracked = ["framing:mr-1-2-1/p3", "framing:mr-9-1-1/p1"];
    expect(
      rereadDecision([r("mr-1-2-1", 4, ["auto"])], tracked, 5).keep
    ).toMatch(/verification or erection/);
    // a record on another read with a similar prefix does not block it
    expect(
      rereadDecision([r("mr-1-2-1", 4, ["auto"])], ["framing:mr-1-2-10/p1"], 5)
    ).toEqual({ again: true, keep: "" });
    // a multi-page sheet: one page touched keeps the whole sheet
    expect(
      rereadDecision(
        [r("mr-1-2-1", 4, ["auto"]), r("mr-1-2-2", 4, ["ok"])],
        [],
        5
      ).again
    ).toBe(false);
  });
  it("keeps a read whose column has a verification or erection record (column keys carry no read key)", () => {
    const p = project();
    for (const x of p.recs) for (const q of x.pcs) q.st = "auto";
    const cfg = MD.noSettings(),
      col = buildWorkspaceCatalog(p.sheets, p.recs, cfg).find(
        q => q.category === "Column"
      )!,
      cols = MS.build(p.sheets, p.recs, cfg).cols,
      rid = cols.find(c => "framing:" + c.key === col.key)!.rid,
      from = p.recs.filter(x => x.key === rid),
      others = p.recs.filter(x => x.key !== rid);
    expect(col.key.startsWith("framing:c:")).toBe(true);
    expect(rereadDecision(from, [], 5, cols).again).toBe(true);
    expect(rereadDecision(from, [col.key], 5, cols).keep).toMatch(
      /verification or erection/
    );
    // the column's record does not hold back a read the column does not come from
    expect(others.length).toBeGreaterThan(0);
    expect(rereadDecision(others.slice(0, 1), [col.key], 5, cols).again).toBe(
      true
    );
  });
});

describe("building the model from the saved auto plan", () => {
  // the two canopy parts as reads: frames at three x positions, column labels 2 ft beside the frame ends
  const frames = (x0: number, tag: string) =>
    [0, 270, 540].map((dx, i) =>
      pc(tag + i, [x0 + dx, 300, x0 + dx, 570], "HSS8X6X1/4", {
        mark: "F" + i,
        st: "ok",
      })
    );
  const labels = (x0: number) => [
    { mark: "C1", size: "HSS8X8X1/2", x: x0 - 36, y: 300 },
    { mark: "C1", size: "HSS8X8X1/2", x: x0 - 30, y: 300 }, // a second label at the same column
    { mark: "C2", size: "HSS8X8X1/2", x: x0 + 135, y: 300 - 10 }, // 7.5 ft from any end: left out
    { mark: "C3", size: "HSS8X8X1/2", x: x0 + 270 + 36, y: 570 }, // beside the middle frame end
  ];
  const sheets = [
    sheetOf(
      1,
      "S101",
      [{ n: 0, state: "issued", pdf: true }],
      "",
      "EAST CANOPY PLAN"
    ),
    sheetOf(
      2,
      "S102",
      [{ n: 0, state: "issued", pdf: true }],
      "",
      "WEST CANOPY PLAN"
    ),
  ];
  const recs = [
    rec(1, 0, frames(400, "a"), { ppf: PPF, w: W, h: H, cols: labels(400) }),
    rec(2, 0, frames(300, "b"), { ppf: PPF, w: W, h: H, cols: [] }),
  ];
  const page = (t: string, x0: number, ml: number, extra: PageText[] = []) =>
    analyzePage(canopyPage(t, x0, ml, extra), {
      key: MD.idOf(x0 === 400 ? 1 : 2, 0, 1),
      sheet: x0 === 400 ? "S101" : "S102",
      title: t,
      ppf: PPF,
      pts: framePts(x0),
    });
  const plan = assemble(
    [
      page("EAST CANOPY PLAN", 400, 950, [
        T("FINISH GRADE EL. 0'-0\"", 1400, 900),
      ]),
      page("WEST CANOPY PLAN", 300, 290),
    ],
    "2026-11-08T00:00:00.000Z"
  );

  it("without the auto plan the plans are listed as needing the Auto builder; with it they are placed and joined", () => {
    const before = MS.build(sheets, recs, MD.noSettings());
    expect(before.pieces).toHaveLength(0);
    expect(before.unplaced.map(u => u.why)).toEqual([MS.NO_GRIDS, MS.NO_GRIDS]);
    const m = MS.build(sheets, recs, { ...MD.noSettings(), auto: plan });
    expect(m.unplaced).toEqual([]);
    expect(m.groups).toBe(1);
    const at = (key: string) => m.pieces.find(q => q.key.endsWith("/" + key))!;
    expect(at("a0").p0.map(v => +v.toFixed(3))).toEqual([22.222, -16.667]);
    // B's first frame (x 300) sits 10 units past the match line: 960 / 18 ft in A's coordinates
    expect(at("b0").p0[0]).toBeCloseTo(960 / 18, 3);
    expect(at("b0").p0[1]).toBeCloseTo(-300 / 18, 3);
    expect(m.pieces.every(q => q.z === 11.6667 && !q.noElev)).toBe(true);
  });

  it("columns snap to the clearly nearest unused frame end, once each, from finish grade to top of steel", () => {
    const m = MS.build(sheets, recs, { ...MD.noSettings(), auto: plan });
    expect(
      m.cols.map(c => [
        c.mark,
        c.xy.map(v => +v.toFixed(3)),
        c.z0,
        c.z1,
        c.stub,
      ])
    ).toEqual([
      ["C1", [22.222, -16.667], 0, 11.6667, false],
      ["C3", [37.222, -31.667], 0, 11.6667, false], // 2 ft beside the x 670 frame end
    ]);
  });
});
