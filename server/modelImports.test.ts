import { randomUUID } from "node:crypto";
import { modelWorkspacePieces, modelWorkspaceEvents } from "../drizzle/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { getTableColumns } from "drizzle-orm";
import {
  modelImportElements,
  modelImports,
  modelJobs,
} from "../drizzle/schema";
import {
  ImportFixture,
  guid,
  storedElement,
  storedImport,
} from "./modelImports.fixture.test";
import {
  MAX_IMPORT_ELEMENTS,
  importPieceFingerprint,
  importPieceKey,
  defaultImportTransform,
} from "../shared/modelImport";
import {
  buildWorkspaceCatalog,
  workspaceModel,
} from "../client/src/features/model/workspaceModel";
import { MD } from "../client/src/features/model/domain";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  access: vi.fn(),
  hasPriv: vi.fn(),
  log: vi.fn(),
}));
vi.mock("./db", () => ({ db: mocks.db }));
vi.mock("./bootstrap", () => ({ ensureBootstrap: vi.fn() }));
vi.mock("./security/guard", () => ({
  requireJobModule: mocks.access,
  hasPriv: mocks.hasPriv,
}));
vi.mock("./services/events", () => ({ logActivity: mocks.log }));
import { modelImportsRouter } from "./routers/modelImports";
import { modelRouter } from "./routers/model";
import {
  EXPORT_GROUPS,
  EXPORT_README,
  exportPaging,
  selectExportColumns,
} from "./services/dataExport";

const context = (
  user: object | null = {
    id: 1,
    name: "Fixture",
    role: "user",
    accessType: "full",
    isActive: true,
  }
) => ({ req: { headers: {} }, res: {}, user }) as unknown as TrpcContext;
const caller = () => modelImportsRouter.createCaller(context());
const elementInput = (n = 100, patch: object = {}) => ({
  guid: guid(n),
  ifcType: "IFCBEAM",
  name: "Beam",
  ...patch,
});
let fixture: ImportFixture;
beforeEach(() => {
  vi.clearAllMocks();
  fixture = new ImportFixture();
  mocks.db.mockResolvedValue(fixture.connection());
  mocks.access.mockImplementation(async (_ctx, projectId) => {
    if (projectId !== 1)
      throw new TRPCError({ code: "FORBIDDEN", message: "Other job" });
  });
  mocks.hasPriv.mockResolvedValue(true);
});

describe("model import access and contract", () => {
  it("lists authorized active imports newest first without exposing storage keys", async () => {
    fixture.seed(modelImports, [
      storedImport(10),
      storedImport(11),
      storedImport(12, { isDeleted: true }),
    ]);
    const result = await caller().list({ projectId: 1 });
    expect(result.canEdit).toBe(true);
    expect(result.imports.map(r => r.id)).toEqual([11, 10]);
    expect(result.imports[0]).toMatchObject({
      createdByName: "Fixture user",
      fileUrl: "/api/model-imports/11/file",
    });
    expect(result.imports[0]).not.toHaveProperty("fileKey");
  });
  it("requires a signed-in active non-passive user", async () => {
    for (const user of [
      null,
      { isActive: false, accessType: "full" },
      { isActive: true, accessType: "passive" },
    ]) {
      await expect(
        modelImportsRouter.createCaller(context(user)).list({ projectId: 1 })
      ).rejects.toMatchObject({ code: user ? "FORBIDDEN" : "UNAUTHORIZED" });
    }
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("checks every record procedure against the import's real project, never a caller's project hint", async () => {
    fixture.seed(modelImports, [storedImport(10, { projectId: 2 })]);
    const api = caller();
    const requests = [
      () => api.elements({ importId: 10 }),
      () => api.saveElements({ importId: 10, elements: [elementInput()] }),
      () => api.finalize({ importId: 10, elementCount: 0, meta: {} }),
      () => api.fail({ importId: 10, message: "Bad model" }),
      () => api.update({ importId: 10, expectedVersion: 1, name: "Renamed" }),
      () => api.remove({ importId: 10, expectedVersion: 1 }),
    ];
    for (const request of requests)
      await expect(request()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.access.mock.calls.every(call => call[1] === 2)).toBe(true);
    expect(fixture.audit.every(a => a.operation === "select")).toBe(true);
  });
  it("checks project access on both collection reads", async () => {
    await expect(caller().list({ projectId: 2 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(caller().pieces({ projectId: 2 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
  it("paginates elements with ascending stable IDs and a next cursor", async () => {
    fixture.seed(modelImportElements, [
      storedElement(103),
      storedElement(101),
      storedElement(102),
    ]);
    const first = await caller().elements({ importId: 10, limit: 2 });
    expect(first.elements.map(el => el.id)).toEqual([101, 102]);
    expect(first.nextCursor).toBe(102);
    const next = await caller().elements({
      importId: 10,
      cursor: first.nextCursor!,
      limit: 2,
    });
    expect(next.elements.map(el => el.id)).toEqual([103]);
    expect(next.nextCursor).toBeNull();
  });
});

describe("transactional IFC indexing and optimistic concurrency", () => {
  it("idempotently upserts by import and guid, deduping repeated IDs within a chunk", async () => {
    const elements = [
      elementInput(1),
      elementInput(2),
      elementInput(1, { name: "Last" }),
    ];
    expect(await caller().saveElements({ importId: 10, elements })).toEqual({
      saved: 2,
      total: 2,
    });
    expect(await caller().saveElements({ importId: 10, elements })).toEqual({
      saved: 2,
      total: 2,
    });
    expect(fixture.all(modelImportElements)).toHaveLength(2);
    expect(
      fixture.all(modelImportElements).find(el => el.guid === guid(1))?.name
    ).toBe("Last");
    expect(
      fixture
        .all(modelImportElements)
        .every(el => el.projectId === 1 && el.importId === 10)
    ).toBe(true);
    expect(mocks.access).toHaveBeenCalledWith(
      expect.anything(),
      1,
      "project.edit"
    );
  });
  it("allows replacement at the cap but refuses additions before writing", async () => {
    fixture.seed(modelImportElements, [storedElement(100)]);
    fixture.countOverride = MAX_IMPORT_ELEMENTS;
    await expect(
      caller().saveElements({ importId: 10, elements: [elementInput(100)] })
    ).resolves.toMatchObject({ total: MAX_IMPORT_ELEMENTS });
    const before = structuredClone(fixture.all(modelImportElements));
    await expect(
      caller().saveElements({ importId: 10, elements: [elementInput(101)] })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.all(modelImportElements)).toEqual(before);
  });
  it("finalizes only when the actual saved row count matches, stores sanitized metadata", async () => {
    await caller().saveElements({ importId: 10, elements: [elementInput()] });
    await expect(
      caller().finalize({ importId: 10, elementCount: 2, meta: {} })
    ).rejects.toThrow(/count does not match/);
    expect(fixture.all(modelImports)[0].status).toBe("processing");
    const result = await caller().finalize({
      importId: 10,
      elementCount: 1,
      meta: { schema: "IFC4", application: " Tekla\u0000 " },
    });
    expect(result.import).toMatchObject({
      status: "ready",
      elementCount: 1,
      meta: { schema: "IFC4", application: "Tekla" },
    });
    await expect(
      caller().saveElements({ importId: 10, elements: [elementInput(101)] })
    ).rejects.toThrow(/processing IFC/);
    await expect(
      caller().finalize({ importId: 10, elementCount: 1, meta: {} })
    ).rejects.toThrow(/processing IFC/);
  });
  it.each(["ready", "failed"])(
    "does not mutate a %s import via parser callbacks",
    async status => {
      fixture.all(modelImports)[0].status = status;
      await expect(
        caller().saveElements({ importId: 10, elements: [elementInput()] })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        caller().fail({ importId: 10, message: "Failure" })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  );
  it("marks parser failures and retains index/file/history", async () => {
    fixture.seed(modelImportElements, [storedElement()]);
    await caller().fail({ importId: 10, message: "Cannot parse this model" });
    expect(fixture.all(modelImports)[0]).toMatchObject({
      status: "failed",
      errorMessage: "Cannot parse this model",
      version: 2,
    });
    expect(fixture.all(modelImportElements)).toHaveLength(1);
  });
  it("renames/re-places/toggles visibility, rejects stale writes, and soft-deletes only", async () => {
    const transform = { ...defaultImportTransform(), dx: 42 };
    const result = await caller().update({
      importId: 10,
      expectedVersion: 1,
      name: "Revision 2",
      visible: false,
      transform,
    });
    expect(result.import).toMatchObject({
      name: "Revision 2",
      visible: false,
      transform,
      version: 2,
    });
    await expect(
      caller().update({ importId: 10, expectedVersion: 1, name: "Stale" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      caller().remove({ importId: 10, expectedVersion: 1 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await caller().remove({ importId: 10, expectedVersion: 2 });
    expect(fixture.all(modelImports)[0]).toMatchObject({
      isDeleted: true,
      visible: false,
      version: 3,
    });
    await expect(caller().elements({ importId: 10 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("rechecks version after acquiring locks and has one winner for simultaneous editors", async () => {
    fixture.onProjectLock = () => {
      fixture.all(modelImports)[0].version = 2;
    };
    await expect(
      caller().update({ importId: 10, expectedVersion: 1, name: "Old" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    fixture.all(modelImports)[0].version = 1;
    const results = await Promise.allSettled(
      [1, 2].map(n =>
        caller().update({ importId: 10, expectedVersion: 1, name: `Edit ${n}` })
      )
    );
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(
      fixture.audit.filter(a => a.locked).some(a => a.table === "projects")
    ).toBe(true);
    expect(
      fixture.audit.filter(a => a.locked).some(a => a.table === "model_imports")
    ).toBe(true);
  });
});

function readySources() {
  fixture.seed(modelImports, [
    storedImport(10, { status: "ready" }),
    storedImport(11, {
      status: "ready",
      visible: false,
      transform: {
        dx: 10,
        dy: 20,
        dz: 30,
        scale: 2,
        rotationDeg: 90,
        upAxis: "y",
      },
    }),
    storedImport(12, { status: "ready", projectId: 2 }),
    storedImport(13, { status: "ready", isDeleted: true }),
    storedImport(14, { status: "processing" }),
    storedImport(15, { status: "ready", format: "glb" }),
  ]);
  fixture.seed(modelImportElements, [
    storedElement(100),
    storedElement(101, { importId: 11, guid: guid(100), pieceMark: "NEW" }),
    storedElement(102, { importId: 11, cx: null }),
    storedElement(103, { importId: 12, projectId: 2 }),
    storedElement(104, { importId: 13 }),
    storedElement(105, { importId: 14 }),
    storedElement(106, { importId: 15 }),
  ]);
}
describe("imported IFC pieces and workspace events", () => {
  it("uses newest active ready IFC import per GlobalId, with placement, null centres, and shared fingerprints", async () => {
    readySources();
    const { pieces } = await caller().pieces({ projectId: 1 });
    expect(pieces).toHaveLength(2);
    const newest = pieces.find(p => p.guid === guid(100))!;
    expect(newest).toMatchObject({
      importId: 11,
      pieceMark: "NEW",
      key: importPieceKey(guid(100)),
    });
    expect(newest.centre![0]).toBeCloseTo(16);
    expect(newest.centre![1]).toBeCloseTo(22);
    expect(newest.centre![2]).toBeCloseTo(34);
    expect(newest.fingerprint).toBe(
      importPieceFingerprint(11, fixture.all(modelImportElements)[1] as any)
    );
    expect(pieces.find(p => p.guid === guid(102))!.centre).toBeNull();
    const base = buildWorkspaceCatalog([], [], MD.cleanSettings({}));
    expect(buildWorkspaceCatalog([], [], MD.cleanSettings({}), [])).toEqual(
      base
    );
    const catalog = buildWorkspaceCatalog([], [], MD.cleanSettings({}), pieces);
    expect(catalog[0]).toMatchObject({
      geometry: null,
      source: [],
      scope: "Imported model",
      estimated: false,
      sourceStale: false,
    });
    expect(workspaceModel(catalog, {}).pieces).toEqual([]);
  });
  const stage = {
    kind: "stage" as const,
    stage: "erected" as const,
    done: true,
    date: "2026-11-08",
    note: "Installed",
    documents: [],
  };
  it("accepts known IFC keys for bulk stage actions and queries only requested IDs from this job", async () => {
    readySources();
    const { pieces } = await caller().pieces({ projectId: 1 });
    fixture.audit = [];
    await modelRouter
      .createCaller(context())
      .workspaceEvent({
        requestId: randomUUID(),
        projectId: 1,
        expectedVersion: 0,
        pieces: pieces.map(({ key, fingerprint }) => ({ key, fingerprint })),
        action: stage,
      });
    const saved = fixture.all(modelJobs)[0];
    expect(saved.version).toBe(1);
    expect(storedWorkspace(pieces[0].key)).toMatchObject({
      stages: { erected: true },
      events: [{ by: 1 }],
    });
    const query = fixture.audit.find(a => a.table === "model_import_elements")!;
    expect(query.sql).toContain("`guid` in");
    expect(query.params).toContain(guid(100));
    expect(query.params).not.toContain(guid(103));
  });
  it("rejects unknown, malformed, foreign-job and stale-fingerprint IFC keys", async () => {
    readySources();
    for (const key of [
      importPieceKey(guid(999)),
      importPieceKey(guid(103)),
      "ifc:malformed",
      importPieceKey(guid(100)),
    ]) {
      await expect(
        modelRouter
          .createCaller(context())
          .workspaceEvent({
            requestId: randomUUID(),
            projectId: 1,
            expectedVersion: 0,
            pieces: [{ key, fingerprint: "wrong" }],
            action: stage,
          })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }
    const foreign = fixture
      .all(modelImportElements)
      .find(el => el.guid === guid(103))!;
    await expect(
      modelRouter
        .createCaller(context())
        .workspaceEvent({
          requestId: randomUUID(),
          projectId: 1,
          expectedVersion: 0,
          pieces: [
            {
              key: importPieceKey(foreign.guid),
              fingerprint: importPieceFingerprint(12, foreign as any),
            },
          ],
          action: stage,
        })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fixture.all(modelJobs)).toEqual([]);
  });
  it("keeps completed stages current immediately on reissue finalization and soft-delete fallback", async () => {
    readySources();
    const piece = (await caller().pieces({ projectId: 1 })).pieces[0];
    await modelRouter
      .createCaller(context())
      .workspaceEvent({
        requestId: randomUUID(),
        projectId: 1,
        expectedVersion: 0,
        pieces: [piece],
        action: stage,
      });
    const history = structuredClone(storedWorkspace(piece.key).events);
    fixture.all(modelImports).push(storedImport(16));
    fixture
      .all(modelImportElements)
      .push(storedElement(200, { importId: 16, guid: piece.guid }));
    await caller().finalize({
      importId: 16,
      elementCount: 1,
      meta: { schema: "IFC4" },
    });
    let record = storedWorkspace(piece.key);
    const revised = (await caller().pieces({ projectId: 1 })).pieces.find(
      p => p.guid === piece.guid
    )!;
    expect(record.fingerprint).toBe(revised.fingerprint);
    expect(record.stages).toEqual({ erected: true });
    expect(record.events).toEqual(history);
    expect(fixture.all(modelJobs)[0].version).toBe(2);
    await caller().remove({ importId: 16, expectedVersion: 2 });
    record = storedWorkspace(piece.key);
    expect(record.fingerprint).toBe(piece.fingerprint);
    expect(record.stages).toEqual({ erected: true });
    expect(record.events).toEqual(history);
    expect(fixture.all(modelJobs)[0].version).toBe(3);
  });
  it("keeps stage history across reissued imports under the same stable GlobalId", async () => {
    readySources();
    const piece = (await caller().pieces({ projectId: 1 })).pieces[0];
    const api = modelRouter.createCaller(context());
    await api.workspaceEvent({
      requestId: randomUUID(),
      projectId: 1,
      expectedVersion: 0,
      pieces: [piece],
      action: stage,
    });
    fixture.all(modelImports).push(storedImport(16, { status: "ready" }));
    fixture
      .all(modelImportElements)
      .push(storedElement(200, { importId: 16, guid: piece.guid }));
    const next = (await caller().pieces({ projectId: 1 })).pieces.find(
      p => p.guid === piece.guid
    )!;
    await api.workspaceEvent({
      requestId: randomUUID(),
      projectId: 1,
      expectedVersion: 1,
      pieces: [next],
      action: { ...stage, stage: "bolted" },
    });
    const record = storedWorkspace(piece.key);
    expect(record.stages).toEqual({ erected: true, bolted: true });
    expect(record.events).toHaveLength(2);
    expect(record.events[0].fingerprint).toBe(piece.fingerprint);
    expect(record.fingerprint).toBe(next.fingerprint);
  });
  it("clearly rejects drawing-only IFC corrections without altering the journal", async () => {
    readySources();
    const piece = (await caller().pieces({ projectId: 1 })).pieces[0];
    await expect(
      modelRouter
        .createCaller(context())
        .workspaceEvent({
          requestId: randomUUID(),
          projectId: 1,
          expectedVersion: 0,
          pieces: [piece],
          action: {
            kind: "correction",
            correction: null,
            note: "",
            documents: [],
          },
        })
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringMatching(/IFC pieces support erection stages/),
    });
    expect(fixture.all(modelJobs)).toEqual([]);
  });
});

describe("IFC administrative export groups", () => {
  it("exports both tables with explicit stable keys, small element pages, and a binary-backup warning", () => {
    for (const [name, table] of [
      ["model_imports", modelImports],
      ["model_import_elements", modelImportElements],
    ] as const) {
      const group = EXPORT_GROUPS.find(g => g.name === name)!;
      expect(
        selectExportColumns(Object.keys(getTableColumns(table)), group.columns)
      ).toEqual(group.columns);
      expect(exportPaging(group)).toMatchObject({ orderKey: "id" });
      expect(exportPaging(group).pageSize).toBeLessThanOrEqual(200);
      expect(EXPORT_README).toContain(`${name}.csv`);
    }
    expect(
      EXPORT_GROUPS.find(g => g.name === "model_imports")!.columns
    ).not.toContain("fileKey");
    expect(EXPORT_README).toContain(
      "Imported IFC/GLB binary files are NOT included"
    );
  });
});

function storedWorkspace(key: string) {
  const row = fixture.all(modelWorkspacePieces).find(r => r.pieceKey === key);
  return row
    ? {
        ...row.state,
        events: fixture
          .all(modelWorkspaceEvents)
          .filter(r => r.pieceKey === key)
          .map(r => r.event),
      }
    : undefined;
}
