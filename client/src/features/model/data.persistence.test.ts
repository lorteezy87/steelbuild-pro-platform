import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCClientError } from "@trpc/client";
import { MD, type ReadRec } from "./domain";

const mocks = vi.hoisted(() => ({
  stateQuery: vi.fn(),
  statePage: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  settings: vi.fn(),
  refresh: vi.fn(),
  toastError: vi.fn(),
  job: { data: undefined as any },
  reg: { data: undefined as any },
  saveOptions: vi.fn(),
  removeOptions: vi.fn(),
  settingsOptions: vi.fn(),
  openPdf: vi.fn(),
  pageGeometry: vi.fn(),
  reader: vi.fn(),
}));
// These tests exercise the hook's persistence callbacks, not React rendering.
vi.mock("react", () => ({
  useCallback: (f: any) => f,
  useMemo: (f: any) => f(),
}));
vi.mock("@tanstack/react-query", () => ({
  keepPreviousData: (previous: unknown) => previous,
  useQuery: (options: any) => {
    mocks.stateQuery(options);
    return { data: {}, isSuccess: true, isLoading: false };
  },
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/ref", () => ({
  useRefData: () => ({ ref: { me: { id: 1 } } }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    drawings: { register: { useQuery: () => mocks.reg } },
    model: {
      job: { useQuery: () => mocks.job },
      saveRead: {
        useMutation: (opts: any) => {
          mocks.saveOptions(opts);
          return { mutateAsync: mocks.save };
        },
      },
      removeRead: {
        useMutation: (opts: any) => {
          mocks.removeOptions(opts);
          return { mutateAsync: mocks.remove };
        },
      },
      saveSettings: {
        useMutation: (opts: any) => {
          mocks.settingsOptions(opts);
          return { mutateAsync: mocks.settings };
        },
      },
    },
    useUtils: () => ({
      model: {
        workspacePieces: { fetch: mocks.statePage },
        job: { invalidate: mocks.refresh },
      },
    }),
  },
}));
vi.mock("../drawings/pdf", () => ({
  openPdfUrl: mocks.openPdf,
  pageGeometry: mocks.pageGeometry,
}));
vi.mock("./reader", () => ({ READER_VERSION: 7, read: mocks.reader }));
import { readSheet, useModel } from "./data";

const rec = (id = 51, version = 3, pg = 1): ReadRec => ({
  ...MD.clean({ w: 100, h: 100 }),
  id,
  version,
  key: MD.idOf(20, 1, pg),
  sid: 20,
  rev: 1,
  pg,
  v: 7,
  by: 1,
  at: "",
});
const conflict = () => {
  const error = new TRPCClientError("Someone else changed this read — reload");
  Object.assign(error, { data: { code: "CONFLICT" } });
  return error;
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.job.data = {
    reads: [],
    canEdit: true,
    settings: { data: MD.noSettings(), version: 10 },
  };
  mocks.reg.data = { sheets: [], sequences: [] };
  mocks.save.mockResolvedValue({ id: 51, version: 4 });
  mocks.remove.mockResolvedValue({ ok: true });
  mocks.settings.mockResolvedValue({ version: 11 });
  mocks.refresh.mockResolvedValue(undefined);
});

describe("model persistence identity/version payloads", () => {
  it("sends the held read ID and version without selecting a newer server row", async () => {
    const api = useModel(1);
    await expect(
      api.save(rec(), MD.clean({}), "accepted a piece")
    ).resolves.toBe(true);
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        sheetId: 20,
        rev: 1,
        page: 1,
        expected: { id: 51, version: 3 },
      })
    );
    expect(mocks.refresh).toHaveBeenCalledWith({ projectId: 1 });
  });
  it("keeps viewer callers without an ID compatible for genuinely new pages", async () => {
    await useModel(1).save(
      { sid: 20, rev: 1, pg: 1, version: 0 },
      MD.clean({}),
      "added by hand"
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ expected: { id: null, version: 0 } })
    );
  });
  it("sends held delete versions and the settings form's version, not the latest query version", async () => {
    const api = useModel(1);
    await api.remove({ id: 51, version: 3 });
    expect(mocks.remove).toHaveBeenCalledWith({ id: 51, version: 3 });
    await api.saveSettings(MD.noSettings(), 4);
    expect(mocks.settings).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 1, expectedVersion: 4 })
    );
  });
  it("disables mutation retries explicitly", () => {
    useModel(1);
    for (const options of [
      mocks.saveOptions,
      mocks.removeOptions,
      mocks.settingsOptions,
    ])
      expect(options).toHaveBeenCalledWith({ retry: false });
  });
});

describe("conflicts are surfaced and reloaded, never silently retried", () => {
  it("returns false, refetches and toasts on a review-save conflict", async () => {
    mocks.save.mockRejectedValueOnce(conflict());
    await expect(
      useModel(1).save(rec(), MD.clean({}), "reviewed")
    ).resolves.toBe(false);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledWith({ projectId: 1 });
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/reloaded/)
    );
  });
  it("also toasts/refetches quiet read conflicts and throws to abort the operation", async () => {
    mocks.save.mockRejectedValueOnce(conflict());
    await expect(
      useModel(1).save(rec(), MD.clean({}), "read", {
        fresh: true,
        quiet: true,
      })
    ).rejects.toBeInstanceOf(TRPCClientError);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/reloaded/)
    );
  });
  it("throws on cleanup conflicts after toast/refetch so later stale deletions do not run", async () => {
    mocks.remove.mockRejectedValueOnce(conflict());
    await expect(
      useModel(1).remove({ id: 51, version: 3 })
    ).rejects.toBeInstanceOf(TRPCClientError);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/nothing cleared/)
    );
  });
  it("returns false and reloads on a settings conflict", async () => {
    mocks.settings.mockRejectedValueOnce(conflict());
    await expect(useModel(1).saveSettings(MD.noSettings(), 4)).resolves.toBe(
      false
    );
    expect(mocks.settings).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/reloaded/)
    );
  });
  it("sends an unattended refresh's guard and leaves reporting its conflict to the caller (no toast)", async () => {
    await useModel(1).save(rec(), MD.clean({}), "read", {
      fresh: true,
      quiet: true,
      auto: { settingsVersion: 10 },
    });
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        fresh: true,
        autoRefresh: { settingsVersion: 10 },
      })
    );
    mocks.save.mockRejectedValueOnce(conflict());
    await expect(
      useModel(1).save(rec(), MD.clean({}), "read", {
        fresh: true,
        quiet: true,
        auto: { settingsVersion: 10 },
      })
    ).rejects.toBeInstanceOf(TRPCClientError);
    expect(mocks.refresh).toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    // ordinary saves never carry the guard
    await useModel(1).save(rec(), MD.clean({}), "reviewed");
    expect(mocks.save).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ autoRefresh: expect.anything() })
    );
  });
});

describe("read-sheet page saves and cleanup", () => {
  it("saves the observed page identity and deletes obsolete pages using their held versions", async () => {
    const old = rec(),
      obsolete = rec(52, 8, 2);
    const api = {
      save: vi.fn().mockResolvedValue(true),
      remove: vi.fn().mockResolvedValue(undefined),
      recs: [old, obsolete],
    };
    const page = { cleanup: vi.fn() };
    const doc = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
    mocks.openPdf.mockResolvedValue(doc);
    mocks.pageGeometry.mockResolvedValue({
      w: 100,
      h: 100,
      text: [{ str: "Framing", x: 0, y: 0 }],
      segs: [],
    });
    mocks.reader.mockReturnValue({
      members: [],
      grids: [],
      columns: [],
      unplaced: [],
      otherViews: [],
    });
    const rev = { n: 1, state: "draft", pdf: "/fixture.pdf", img: null };
    const sheet = {
      id: 20,
      sheet: "E-1",
      title: "Framing",
      seq: "",
      revs: [rev],
    };
    await expect(readSheet(api, sheet, rev)).resolves.toMatchObject({
      ok: true,
    });
    expect(api.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 51, version: 3, sid: 20, pg: 1 }),
      expect.any(Object),
      expect.any(String),
      { fresh: true, quiet: true }
    );
    expect(api.remove).toHaveBeenCalledWith({ id: 52, version: 8 });
    expect(page.cleanup).toHaveBeenCalled();
    expect(doc.destroy).toHaveBeenCalled();
  });
  const oneRead = () => {
    const page = { cleanup: vi.fn() };
    mocks.openPdf.mockResolvedValue({
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      destroy: vi.fn().mockResolvedValue(undefined),
    });
    mocks.pageGeometry.mockResolvedValue({
      w: 100,
      h: 100,
      text: [{ s: "Framing", x: 0, y: 0, w: 30, h: 6, rot: 0 }],
      segs: [],
    });
    mocks.reader.mockReturnValue({
      members: [],
      grids: [],
      columns: [],
      unplaced: [],
      otherViews: [],
    });
  };
  it("re-reading a revision keeps its own hand-set level and T.O.S., not a newer revision's read", async () => {
    oneRead();
    const issued = { n: 0, state: "issued", pdf: "/issued.pdf", img: null },
      draft = { n: 1, state: "draft", pdf: "/draft.pdf", img: null };
    const hand: ReadRec = {
      ...MD.clean({
        w: 100,
        h: 100,
        lvl: "Roof",
        lvlBy: "hand",
        tos: 25,
        tosBy: "hand",
      }),
      id: 60,
      version: 2,
      key: MD.idOf(20, 0, 1),
      sid: 20,
      rev: 0,
      pg: 1,
      v: 4,
      by: 1,
      at: "",
    };
    const newer: ReadRec = {
      ...MD.clean({
        w: 100,
        h: 100,
        lvl: "Draft",
        lvlBy: "read",
        tos: 15,
        tosBy: "read",
      }),
      id: 61,
      version: 1,
      key: MD.idOf(20, 1, 1),
      sid: 20,
      rev: 1,
      pg: 1,
      v: 4,
      by: 1,
      at: "",
    };
    const api = {
      save: vi.fn().mockResolvedValue(true),
      remove: vi.fn().mockResolvedValue(undefined),
      recs: [hand, newer],
    };
    await readSheet(
      api,
      {
        id: 20,
        sheet: "E-1",
        title: "Framing",
        seq: "",
        revs: [issued, draft],
      },
      issued
    );
    expect(api.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 60, version: 2, rev: 0 }),
      expect.objectContaining({
        lvl: "Roof",
        lvlBy: "hand",
        tos: 25,
        tosBy: "hand",
      }),
      expect.any(String),
      { fresh: true, quiet: true }
    );
  });
  it("passes the Auto builder's guard to every page save of an unattended refresh", async () => {
    oneRead();
    const rev = { n: 1, state: "draft", pdf: "/fixture.pdf", img: null };
    const api = {
      save: vi.fn().mockResolvedValue(true),
      remove: vi.fn().mockResolvedValue(undefined),
      recs: [rec()],
    };
    await readSheet(
      api,
      { id: 20, sheet: "E-1", title: "Framing", seq: "", revs: [rev] },
      rev,
      { auto: { settingsVersion: 9 } }
    );
    expect(api.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 51, version: 3 }),
      expect.any(Object),
      expect.any(String),
      { fresh: true, quiet: true, auto: { settingsVersion: 9 } }
    );
  });
});

describe("normalized current state loading", () => {
  const piece = (id: number) => ({
    id,
    key: `piece-${id}`,
    record: { name: `Piece ${id}`, fingerprint: "fp", stages: {}, events: [] },
  });
  it("assembles bounded pages with the same expected version and omits all state from settings saves", async () => {
    mocks.statePage
      .mockResolvedValueOnce({ pieces: [piece(1)], nextCursor: 1 })
      .mockResolvedValueOnce({ pieces: [piece(2)], nextCursor: null });
    const api = useModel(1);
    const options = mocks.stateQuery.mock.calls[0][0];
    expect(options.queryKey).toEqual(["modelWorkspace", 1, 10]);
    const workspace = await options.queryFn({
      signal: new AbortController().signal,
    });
    expect(Object.keys(workspace)).toEqual(["piece-1", "piece-2"]);
    expect(mocks.statePage.mock.calls.map(c => c[0])).toEqual([
      { projectId: 1, afterId: 0, expectedVersion: 10 },
      { projectId: 1, afterId: 1, expectedVersion: 10 },
    ]);
    await api.saveSettings({ ...MD.noSettings(), workspace }, 10);
    expect(mocks.settings.mock.calls[0][0].data.workspace).toBeUndefined();
  });
  it("rejects the whole assembly when another editor changes version between pages", async () => {
    mocks.statePage
      .mockResolvedValueOnce({ pieces: [piece(1)], nextCursor: 1 })
      .mockRejectedValueOnce(conflict());
    useModel(1);
    const options = mocks.stateQuery.mock.calls[0][0];
    await expect(
      options.queryFn({ signal: new AbortController().signal })
    ).rejects.toBeInstanceOf(TRPCClientError);
    expect(mocks.statePage).toHaveBeenCalledTimes(2);
  });
  it("stops paging a cancelled project load and namespaces the next project cache", async () => {
    const controller = new AbortController();
    mocks.statePage.mockImplementationOnce(async () => {
      controller.abort();
      return { pieces: [piece(1)], nextCursor: 1 };
    });
    useModel(1);
    const first = mocks.stateQuery.mock.calls[0][0];
    await expect(
      first.queryFn({ signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.statePage).toHaveBeenCalledTimes(1);
    useModel(2);
    expect(mocks.stateQuery.mock.calls[1][0].queryKey).toEqual([
      "modelWorkspace",
      2,
      10,
    ]);
  });
});
