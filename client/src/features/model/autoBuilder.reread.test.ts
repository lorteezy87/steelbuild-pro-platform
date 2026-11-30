// Plan §15 review fix: the Auto builder queues sheets read by an older reader, then reads them one by one. A sheet
// reviewed or tracked while the queue runs must be judged again on the newest data and kept, and every re-read is sent
// with the server guard (settings version) so a change the client has not seen yet is not replaced either.
// React hooks are replaced by slot-based stand-ins so the component's handlers run without a DOM.
import { beforeEach, describe, expect, it, vi } from "vitest";
const hooks = vi.hoisted(() => ({
  slots: [] as any[],
  index: 0,
  openPdf: vi.fn(),
  geo: vi.fn(),
}));
vi.mock("react", () => ({
  useRef: (init: any) => {
    const i = hooks.index++;
    return hooks.slots[i] ?? (hooks.slots[i] = { current: init });
  },
  useState: (init: any) => {
    const i = hooks.index++;
    if (!(i in hooks.slots))
      hooks.slots[i] = typeof init === "function" ? init() : init;
    return [
      hooks.slots[i],
      (v: any) =>
        (hooks.slots[i] = typeof v === "function" ? v(hooks.slots[i]) : v),
    ];
  },
  useMemo: (fn: any) => fn(),
  useEffect: () => {},
  useCallback: (fn: any) => fn,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/ui/button", () => ({ Button: () => null }));
vi.mock("@/hooks/useFullscreen", () => ({
  useFullscreen: () => ({ active: false, toggle: vi.fn(), exit: vi.fn() }),
}));
vi.mock("@/components/ks/FullscreenButton", () => ({
  FullscreenButton: () => null,
  FullscreenViewerBar: () => null,
}));
vi.mock("./StairSetBuilder", () => ({ StairSetBuilder: () => null }));
vi.mock("./View3D", () => ({ View3D: () => null }));
vi.mock("@/lib/ref", () => ({
  useRefData: () => ({ ref: { me: { id: 1 } } }),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {} }));
vi.mock("../drawings/pdf", () => ({
  openPdfUrl: hooks.openPdf,
  pageGeometry: hooks.geo,
}));
import { AutoBuilder } from "./AutoBuilder";
import { MD } from "./domain";
import { pc, rec, sheetOf } from "./fixtures";

const render = (api: any) => {
  hooks.index = 0;
  return AutoBuilder({
    api,
    openSheet: () => {},
    onOpenModel: () => {},
  } as any);
};
const buildClick = (tree: any): any => {
  if (!tree || typeof tree !== "object") return null;
  if (Array.isArray(tree)) {
    for (const item of tree) {
      const hit = buildClick(item);
      if (hit) return hit;
    }
    return null;
  }
  if (tree.props?.children === "Build 3D model") return tree.props.onClick;
  return buildClick(tree.props?.children);
};
beforeEach(() => {
  hooks.slots = [];
  hooks.index = 0;
  vi.clearAllMocks();
  hooks.openPdf.mockResolvedValue({
    numPages: 1,
    getPage: async () => ({ cleanup: () => {} }),
    destroy: async () => {},
  });
  hooks.geo.mockResolvedValue({
    w: 100,
    h: 100,
    text: [{ s: "FRAME", x: 10, y: 10, w: 30, h: 10, rot: 0 }],
    segs: [],
  });
});

describe("Auto builder re-read queue", () => {
  const sheets = [
    sheetOf(1, "E1", [{ n: 0, state: "issued", pdf: true }]),
    sheetOf(2, "E2", [{ n: 0, state: "issued", pdf: true }]),
  ];
  // fixtures' reads are from reader v4, older than the current reader
  const initial = [
    rec(1, 0, [pc("p1", "B1", "W12X26", 10, "auto")]),
    rec(2, 0, [pc("p1", "B2", "W12X26", 10, "auto")]),
  ];
  const apiOf = (recs: any[], save: any, refresh: any, version = 7) => ({
    sheets,
    recs,
    cfg: MD.noSettings(),
    canEdit: true,
    job: { data: { settings: { version } } },
    save,
    remove: vi.fn(),
    refresh,
  });

  it("keeps a queued sheet that was reviewed by hand while an earlier sheet was being read", async () => {
    const reviewed = {
      ...initial[1],
      version: 2,
      pcs: [
        {
          ...initial[1].pcs[0],
          st: "edit" as const,
          a: [0, 0, 120, 0] as [number, number, number, number],
        },
      ],
    };
    const save = vi.fn(async () => true),
      refresh = vi.fn(async () => {});
    const first = apiOf(initial, save, refresh);
    // the first save happens while someone reviews E2: the next render carries the reviewed read
    save.mockImplementationOnce(async () => {
      render(apiOf([initial[0], reviewed], save, refresh));
      return true;
    });
    const onClick = buildClick(render(first));
    expect(onClick).toBeTypeOf("function");
    onClick();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    const sids = save.mock.calls.map(([base]: any) => base.sid);
    expect(sids).toEqual([1]);
    // the one re-read went out with the server guard at the model settings version it was judged on
    expect((save.mock.calls[0] as any[])[3]).toEqual({
      fresh: true,
      quiet: true,
      auto: { settingsVersion: 7 },
    });
  });

  it("re-reads every untouched sheet with the guard", async () => {
    const save = vi.fn(async () => true),
      refresh = vi.fn(async () => {});
    const onClick = buildClick(render(apiOf(initial, save, refresh, 3)));
    onClick();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(save.mock.calls.map(([base]: any) => base.sid)).toEqual([1, 2]);
    for (const call of save.mock.calls as any[][])
      expect(call[3]).toMatchObject({
        fresh: true,
        auto: { settingsVersion: 3 },
      });
  });
});
