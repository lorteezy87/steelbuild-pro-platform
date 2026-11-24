import { it, expect } from "vitest";
import { buildWorkspaceCatalog, correctedPiece } from "./workspaceModel";
import { newFlight } from "../../../../shared/stairs";
import { MD } from "./domain";
it("catalogs manual pieces with geometry-sensitive identities and applies reversible corrections", () => {
  const flight = {
    ...newFlight(),
    id: "test",
    name: "Manual",
    run: 10,
    width: 4,
    bottom: 0,
    top: 8,
    risers: 14,
  };
  const first = buildWorkspaceCatalog([], [], {
    ...MD.noSettings(),
    stairs: [flight],
  });
  expect(first.length).toBeGreaterThan(15);
  const item = first[0],
    p = item.geometry!;
  const c = {
    p0: [1, 2] as [number, number],
    p1: [5, 2] as [number, number],
    z: 0,
    endZ: 0,
    depth: 12,
    width: 2,
  };
  expect(correctedPiece(p, c).len).toBe(4);
  expect(p.p0).not.toEqual([1, 2]);
  const changed = buildWorkspaceCatalog([], [], {
    ...MD.noSettings(),
    stairs: [{ ...flight, risers: 15 }],
  });
  expect(changed.find(x => x.key === item.key)?.fingerprint).not.toBe(
    item.fingerprint
  );
});
import { evidenceIsCurrent } from "./workspaceModel";
it("invalidates model and separate evidence when a PDF is replaced at the same revision", () => {
  const sheets = [
    {
      id: 5,
      sheet: "E1",
      title: "Plan",
      seq: "",
      revs: [
        {
          n: 0,
          state: "draft",
          pdf: "/pdf",
          img: null,
          identity: "attachment-a",
        },
      ],
    },
  ];
  const flight = {
    ...newFlight(),
    id: "test",
    name: "Manual",
    sheetId: 5,
    rev: 0,
    run: 10,
    width: 4,
    bottom: 0,
    top: 8,
    risers: 14,
  };
  const cfg = { ...MD.noSettings(), stairs: [flight] };
  const before = buildWorkspaceCatalog(sheets, [], cfg);
  const evidence = {
    sheetId: 5,
    rev: 0,
    page: 1,
    sourceIdentity: "attachment-a",
    region: [
      [0, 0],
      [1, 1],
    ] as [[number, number], [number, number]],
  };
  expect(evidenceIsCurrent(evidence, sheets)).toBe(true);
  sheets[0].revs[0].identity = "attachment-b";
  expect(buildWorkspaceCatalog(sheets, [], cfg)[0].fingerprint).not.toBe(
    before[0].fingerprint
  );
  expect(evidenceIsCurrent(evidence, sheets)).toBe(false);
});
it("includes unplaced current framing pieces alongside manual stairs", () => {
  const sheets = [
    {
      id: 1,
      sheet: "S1",
      title: "Plan",
      seq: "",
      revs: [{ n: 0, state: "draft", pdf: "/pdf", img: null }],
    },
  ];
  const data = MD.clean({
    w: 100,
    h: 100,
    ppf: 0,
    pcs: [
      {
        id: "beam",
        k: "beam",
        mark: "B1",
        size: "W12X26",
        a: [0, 0, 50, 0],
        len: 10,
        st: "auto",
        ends: [],
        via: "",
      },
    ],
  });
  const rec = {
    ...data,
    key: MD.idOf(1, 0, 1),
    id: 1,
    sid: 1,
    rev: 0,
    pg: 1,
    v: 1,
    version: 1,
    by: 1,
    at: "",
  };
  const all = buildWorkspaceCatalog(sheets, [rec], MD.noSettings());
  expect(all).toHaveLength(1);
  expect(all[0].name).toContain("B1");
  expect(all[0].geometry).toBeNull();
});
import { workspaceModel } from "./workspaceModel";
it("keeps milestone colors stable when only one stage category is visible", () => {
  const flight = {
    ...newFlight(),
    id: "color",
    name: "Manual",
    run: 10,
    width: 4,
    bottom: 0,
    top: 8,
    risers: 14,
  };
  const pieces = buildWorkspaceCatalog([], [], {
    ...MD.noSettings(),
    stairs: [flight],
  });
  expect(workspaceModel(pieces, {}, false, "delivered").seqs).toEqual([
    "Not recorded",
    "Complete",
  ]);
});
