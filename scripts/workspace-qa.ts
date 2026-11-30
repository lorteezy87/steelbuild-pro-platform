import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { users, projects, modelJobs } from "../drizzle/schema";
import { db } from "../server/db";
import { appRouter } from "../server/routers";
import { MD } from "../client/src/features/model/domain";
import { buildWorkspaceCatalog } from "../client/src/features/model/workspaceModel";
assert.equal(
  new URL(process.env.DATABASE_URL!).pathname,
  "/steelbuild_local_test"
);
const d = await db();
let baseline: any,
  projectId = 0;
try {
  const [user] = await d
    .select()
    .from(users)
    .where(eq(users.email, "qa@example.test"));
  const [project] = await d
    .select()
    .from(projects)
    .where(eq(projects.code, "LOCAL-UI-QA"));
  projectId = project.id;
  const ctx = {
    user,
    quiet: true,
    req: { headers: {} },
    res: { cookie() {}, clearCookie() {} },
  } as any;
  const c = appRouter.createCaller(ctx);
  baseline = await c.model.job({ projectId });
  const register = await c.drawings.register({ projectId });
  const sheets = register.sheets.map(s => ({
    id: s.id,
    sheet: s.sheetNumber,
    title: s.title,
    seq: s.sequenceTaskId ? String(s.sequenceTaskId) : "",
    revs: s.revs.map(r => ({
      n: r.number,
      state: r.state,
      identity: r.fileKey || r.url || r.previewKey || r.previewUrl || undefined,
      pdf: !(r.mimeType ?? "").startsWith("image/") ? r.url : null,
      img:
        r.previewUrl ||
        ((r.mimeType ?? "").startsWith("image/") ? r.url : null),
    })),
  }));
  const reads = baseline.reads.map((r: any) => ({
    ...r.data,
    key: MD.idOf(r.sheetId, r.rev, r.page),
    id: r.id,
    sid: r.sheetId,
    rev: r.rev,
    pg: r.page,
    v: r.readerVersion,
    version: r.version,
    by: r.readBy,
    at: "",
  }));
  const catalog = buildWorkspaceCatalog(
    sheets,
    reads,
    MD.cleanSettings(baseline.settings.data)
  );
  assert.ok(catalog.length > 1500);
  const piece = catalog.find(
    p =>
      / Stair \d+$/.test(p.scope) && !baseline.settings.data.workspace?.[p.key]
  )!;
  let version = baseline.settings.version;
  const pieces = [{ key: piece.key, fingerprint: piece.fingerprint }];
  const send = async (action: any) => {
    const result = await c.model.workspaceEvent({
      projectId,
      requestId: randomUUID(),
      pieces,
      expectedVersion: version,
      action,
    });
    version = result.version;
  };
  const source = piece.source[0],
    sourceIdentity = sheets
      .find(s => s.id === source.sheetId)!
      .revs.find(r => r.n === source.rev)!.identity;
  const evidence = {
    ...source,
    sourceIdentity,
    region: [
      [0.1, 0.1],
      [0.6, 0.6],
    ] as [[number, number], [number, number]],
  };
  await send({
    kind: "review",
    evidence,
    checks: [{ label: "QA only dimension", value: 4.5, unit: "ft" }],
    note: "Synthetic QA check, not engineering verification",
    documents: [],
  });
  const g = piece.geometry!;
  await send({
    kind: "correction",
    correction: {
      p0: g.p0,
      p1: g.p1,
      z: g.z + 1,
      endZ: (g.endZ ?? g.z) + 1,
      depth: g.shape.d,
      width: g.shape.b,
    },
    note: "QA translation",
    documents: [],
  });
  let read = await c.model.job({ projectId });
  assert.equal(read.settings.data.workspace![piece.key].review, undefined);
  const photo = await c.collab.upload({
    projectId,
    name: "Workspace synthetic QA pixel",
    category: "photos",
    revision: "1",
    file: {
      fileName: "workspace-qa.png",
      mimeType: "image/png",
      base64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6f3sAAAAASUVORK5CYII=",
    },
  });
  await send({
    kind: "stage",
    stage: "erected",
    done: true,
    date: "2026-11-07",
    note: "QA only",
    documents: [photo.id],
  });
  await send({
    kind: "stage",
    stage: "erected",
    done: false,
    date: "2026-11-07",
    note: "QA undo",
    documents: [],
  });
  read = await c.model.job({ projectId });
  const rec = read.settings.data.workspace![piece.key];
  assert.equal(rec.events.length, 4);
  assert.ok(rec.events[2].action.documents.length === 1);
  assert.equal(rec.stages.erected, false);
  assert.equal(rec.stages.delivered, undefined);
  assert.equal(rec.events[0].by, user.id);
  assert.deepEqual(read.settings.data.stairs, baseline.settings.data.stairs);
  await assert.rejects(
    () =>
      c.model.workspaceEvent({
        projectId,
        requestId: randomUUID(),
        pieces,
        expectedVersion: version - 1,
        action: {
          kind: "stage",
          stage: "delivered",
          done: true,
          date: "2026-11-07",
          note: "",
          documents: [],
        },
      }),
    /changed/
  );
  await assert.rejects(
    () =>
      c.model.workspaceEvent({
        projectId,
        requestId: randomUUID(),
        pieces,
        expectedVersion: version,
        action: {
          kind: "link",
          evidence: { ...evidence, sourceIdentity: "replaced" },
          note: "",
          documents: [],
        },
      }),
    /attachment/
  );
  const saved = await c.model.saveSettings({
    projectId,
    data: { ...read.settings.data, workspace: {} },
    expectedVersion: version,
  });
  version = saved.version;
  assert.deepEqual(
    (await c.model.job({ projectId })).settings.data.workspace,
    read.settings.data.workspace
  );
  const anon = appRouter.createCaller({ ...ctx, user: null });
  await assert.rejects(() =>
    anon.model.workspaceEvent({
      projectId,
      requestId: randomUUID(),
      pieces,
      expectedVersion: version,
      action: { kind: "rebase", note: "Unauthorized test", documents: [] },
    })
  );
  console.log(
    "PASS: real 1590+ piece catalog, attributed review, correction clears check, stage/undo history, unchanged manual models, stale version/attachment/anonymous rejection, general settings preserves journal."
  );
} finally {
  if (baseline && projectId) {
    const [now] = await d
      .select()
      .from(modelJobs)
      .where(eq(modelJobs.projectId, projectId));
    await d
      .update(modelJobs)
      .set({ data: baseline.settings.data, version: now.version + 1 })
      .where(eq(modelJobs.projectId, projectId));
    console.log("QA-only baseline restored.");
  }
  await d.$client.end();
}
