import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { runWithTenant, type Tenant } from "../tenancy";
import { db, closeTenantDatabases } from "../db";
import { modelRouter } from "../routers/model";
import { migrateModelHistory } from "./modelHistory";
import { assertProjectHasNoAuditHistory } from "./projectRetention";
import { projects } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
vi.mock("../bootstrap", () => ({ ensureBootstrap: async () => {} }));
vi.mock("../security/guard", () => ({
  requireJobModule: async () => {},
  hasPriv: async () => true,
}));
const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("normalized history real tenant MySQL", () => {
  let admin: Pool;
  const pools: Pool[] = [];
  const tenants: Tenant[] = [];
  const oldShared = process.env.SHARED_HOSTING;
  const names = [0, 1].map(i => `keystone_history_test_${Date.now()}_${i}`);
  const caller = () =>
    modelRouter.createCaller({
      user: { id: 7, name: "Reviewer", isActive: true, accessType: "full" },
      req: {},
    } as any);
  const action = {
    kind: "stage" as const,
    stage: "erected" as const,
    done: true,
    date: "2026-11-09",
    note: "x".repeat(2000),
    documents: [],
  };
  const event = {
    action,
    at: "2026-11-09T00:00:00.000Z",
    by: 7,
    author: "Reviewer",
    fingerprint: "fp",
  };
  const record = {
    name: "Piece",
    fingerprint: "fp",
    stages: { erected: true },
    events: [event],
  };
  const scoped = <T>(i: number, fn: () => T) => runWithTenant(tenants[i], fn);
  const rows = async (i: number, sql: string) =>
    (await pools[i].query(sql))[0] as any[];
  beforeAll(async () => {
    admin = mysql.createPool(url!);
    process.env.SHARED_HOSTING = "true";
    for (const [i, name] of names.entries()) {
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      pools.push(mysql.createPool(uri.toString()));
      tenants.push({
        id: `history-${i}`,
        hosts: [],
        databaseUrl: uri.toString(),
        storageRoot: "unused",
        env: {},
      });
      for (const file of readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort())
        for (const sql of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(s => s.trim()))
          await pools[i].query(sql);
    }
  }, 60000);
  afterAll(async () => {
    await closeTenantDatabases();
    for (const p of pools) await p.end();
    if (admin) {
      for (const name of names) await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
    if (oldShared === undefined) delete process.env.SHARED_HOSTING;
    else process.env.SHARED_HOSTING = oldShared;
  });
  beforeEach(async () => {
    for (const p of pools) {
      for (const table of [
        "production_events",
        "daily_report_postings",
        "tenant_invitations",
        "model_workspace_receipts",
        "model_workspace_events",
        "model_workspace_pieces",
        "model_jobs",
        "model_import_elements",
        "model_imports",
        "daily_reports",
        "tasks",
        "projects",
      ])
        await p.query(`DELETE FROM ${table}`);
      await p.query("INSERT INTO projects(id,code,name) VALUES(1,'ONE','One')");
    }
  });
  it("atomically converts >8MB legacy without dropping any event; bounded stable export and tenant isolation", async () => {
    const workspace = Object.fromEntries(
      Array.from({ length: 42 }, (_, i) => [
        "piece-" + i,
        {
          ...record,
          events: Array.from({ length: 100 }, (_, n) => ({
            ...event,
            author: `${i}:${n}`,
          })),
        },
      ])
    );
    expect(Buffer.byteLength(JSON.stringify(workspace))).toBeGreaterThan(
      8 * 1024 * 1024
    );
    await pools[0].query(
      "INSERT INTO model_jobs(projectId,data,version) VALUES(1,?,4)",
      [JSON.stringify({ workspace })]
    );
    await scoped(0, () => caller().job({ projectId: 1 }));
    expect(
      (await rows(0, "SELECT data FROM model_jobs"))[0].data.workspace
    ).toBeUndefined();
    expect(await rows(0, "SELECT id FROM model_workspace_events")).toHaveLength(
      4200
    );
    const first = await scoped(0, () =>
      caller().workspaceHistory({ projectId: 1 })
    );
    expect(first.events).toHaveLength(100);
    const all = [...first.events];
    let afterId = first.nextCursor;
    while (afterId !== null) {
      const page = await scoped(0, () =>
        caller().workspaceHistory({
          projectId: 1,
          afterId: afterId!,
          throughId: first.throughId,
        })
      );
      all.push(...page.events);
      afterId = page.nextCursor;
    }
    expect(all).toHaveLength(4200);
    expect(all.slice(0, 100).map(r => r.event.author)).toEqual(
      Array.from({ length: 100 }, (_, n) => `0:${n}`)
    );
    expect(
      (await scoped(1, () => caller().workspaceHistory({ projectId: 1 })))
        .events
    ).toHaveLength(0);
    await expect(
      scoped(0, () =>
        caller().workspacePieces({ projectId: 1, expectedVersion: 3 })
      )
    ).rejects.toThrow("settings");
  }, 60000);
  it("continues appending beyond 8MB and beyond 200 events per piece with bounded state", async () => {
    const guid = "0000000000000000000001";
    await pools[0].query(
      "INSERT INTO model_imports(id,projectId,name,format,fileName,fileKey,sizeBytes,sha256,status) VALUES(1,1,'IFC','ifc','a.ifc','a',1,REPEAT('a',64),'ready')"
    );
    await pools[0].query(
      "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(1,1,?,'IFCBEAM','Beam',8)",
      [guid]
    );
    const { loadImportedPieces } = await import("./modelImports");
    const piece = await scoped(0, async () => {
      const d = await db();
      return (await loadImportedPieces(d, 1, [guid]))[0];
    });
    const workspace = Object.fromEntries(
      Array.from({ length: 42 }, (_, i) => [
        "archived-" + i,
        { ...record, events: Array.from({ length: 100 }, () => event) },
      ])
    );
    workspace[piece.key] = {
      ...record,
      fingerprint: piece.fingerprint,
      events: Array.from({ length: 200 }, () => ({
        ...event,
        fingerprint: piece.fingerprint,
      })),
    };
    await pools[0].query(
      "INSERT INTO model_jobs(projectId,data,version) VALUES(1,?,1)",
      [JSON.stringify({ workspace })]
    );
    const input = {
      projectId: 1,
      requestId: randomUUID(),
      expectedVersion: 1,
      pieces: [{ key: piece.key, fingerprint: piece.fingerprint }],
      action,
    };
    await scoped(0, () => caller().workspaceEvent(input));
    await scoped(0, () =>
      caller().workspaceEvent({
        ...input,
        requestId: randomUUID(),
        expectedVersion: 2,
      })
    );
    const bytes = (
      await rows(
        0,
        "SELECT SUM(OCTET_LENGTH(CAST(event AS CHAR))) AS bytes FROM model_workspace_events"
      )
    )[0].bytes;
    expect(Number(bytes)).toBeGreaterThan(8 * 1024 * 1024);
    const page = await scoped(0, () =>
      caller().workspacePieces({ projectId: 1, expectedVersion: 3 })
    );
    expect(page.pieces.find(p => p.key === piece.key)!.record.events).toEqual(
      []
    );
    expect(
      Buffer.byteLength(
        JSON.stringify(
          (await scoped(0, () => caller().job({ projectId: 1 }))).settings
        )
      )
    ).toBeLessThan(1000);
    const events = await rows(
      0,
      "SELECT id FROM model_workspace_events WHERE pieceKey='" + piece.key + "'"
    );
    expect(events).toHaveLength(202);
  }, 60000);
  it("retention guard allows a clean project and rejects legacy, normalized, production, posting and invitation audit", async () => {
    const guard = () =>
      scoped(0, async () => {
        const d = await db();
        return d.transaction(async tx => {
          await tx
            .select()
            .from(projects)
            .where(eq(projects.id, 1))
            .for("update");
          await assertProjectHasNoAuditHistory(tx, 1);
        });
      });
    await expect(guard()).resolves.toBeUndefined();
    const cases = [
      [
        "model_jobs",
        "INSERT INTO model_jobs(projectId,data,version) VALUES(1,JSON_OBJECT('workspace',JSON_OBJECT('piece',JSON_OBJECT())),1)",
      ],
      [
        "model_workspace_pieces",
        "INSERT INTO model_workspace_pieces(projectId,pieceKey,state) VALUES(1,'piece',JSON_OBJECT())",
      ],
      [
        "model_workspace_events",
        "INSERT INTO model_workspace_events(projectId,pieceKey,event) VALUES(1,'piece',JSON_OBJECT())",
      ],
      [
        "model_workspace_receipts",
        "INSERT INTO model_workspace_receipts(projectId,requestId,payloadHash,version) VALUES(1,'request',REPEAT('a',64),1)",
      ],
      [
        "production_events",
        "INSERT INTO production_events(projectId,reportId,taskId,requestId,pieceKey,fingerprint,name,workDate,tons,sourceSnapshot,createdBy) VALUES(1,1,1,'request','piece','fp','piece','2026-11-09',0,JSON_OBJECT(),7)",
      ],
      [
        "daily_report_postings",
        "INSERT INTO daily_report_postings(reportId,action,actorId,snapshot) VALUES(1,'approve',7,JSON_OBJECT('report',JSON_OBJECT('projectId',1)))",
      ],
      [
        "tenant_invitations",
        "INSERT INTO tenant_invitations(tokenHash,email,roleKey,projectId,expiresAt,createdBy) VALUES(REPEAT('a',64),'fixture@example.test','viewer',1,'2026-11-10',7)",
      ],
    ];
    // Production and postings hang off a daily report and a task; the database refuses them alone.
    await pools[0].query(
      "INSERT INTO tasks(id,projectId,name,kind) VALUES(1,1,'Sequence','sequence')"
    );
    await pools[0].query(
      "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(1,1,'2026-11-09','draft')"
    );
    for (const [table, insert] of cases) {
      await pools[0].query(insert);
      await expect(guard()).rejects.toMatchObject({ code: "CONFLICT" });
      await pools[0].query(`DELETE FROM ${table}`);
      await expect(guard()).resolves.toBeUndefined();
    }
  });
  it("migration rollback retains legacy and leaves no partial archive", async () => {
    await pools[0].query(
      "INSERT INTO model_jobs(projectId,data,version) VALUES(1,?,1)",
      [JSON.stringify({ workspace: { one: record } })]
    );
    await expect(
      scoped(0, async () => {
        const d = await db();
        await d.transaction(async tx => {
          await tx
            .select()
            .from(projects)
            .where(eq(projects.id, 1))
            .for("update");
          await migrateModelHistory(tx, 1);
          throw new Error("injected");
        });
      })
    ).rejects.toThrow("injected");
    expect(await rows(0, "SELECT id FROM model_workspace_events")).toHaveLength(
      0
    );
    expect(
      (await rows(0, "SELECT data FROM model_jobs"))[0].data.workspace.one
        .events
    ).toHaveLength(1);
  });
  it("bulk milestones (opt-in): several stages for many pieces in one transaction, skip unchanged, tolerate a stale job version, never duplicate on retry", async () => {
    await pools[0].query(
      "INSERT INTO model_imports(id,projectId,name,format,fileName,fileKey,sizeBytes,sha256,status) VALUES(1,1,'IFC','ifc','a.ifc','a',1,REPEAT('a',64),'ready')"
    );
    const guids = Array.from({ length: 30 }, (_, i) =>
      String(i + 1).padStart(22, "0")
    );
    for (const g of guids)
      await pools[0].query(
        "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(1,1,?,'IFCBEAM','Beam',8)",
        [g]
      );
    const { loadImportedPieces } = await import("./modelImports");
    const pieces = (
      await scoped(0, async () => {
        const d = await db();
        return loadImportedPieces(d, 1, guids);
      })
    ).map(p => ({ key: p.key, fingerprint: p.fingerprint }));
    expect(pieces).toHaveLength(30);
    const st = (stage: string, done = true) => ({
      kind: "stage" as const,
      stage: stage as any,
      done,
      date: "2026-11-09",
      note: "",
      documents: [],
    });
    await scoped(0, () =>
      caller().workspaceEvent({
        projectId: 1,
        requestId: randomUUID(),
        expectedVersion: 0,
        pieces: pieces.slice(0, 10),
        action: st("erected"),
      })
    );
    // Stale expected version (0, actual 1) is tolerated only in bulk mode.
    const bulk = {
      projectId: 1,
      requestId: randomUUID(),
      expectedVersion: 0,
      bulk: true,
      pieces,
      action: st("delivered"),
      moreStages: [st("erected"), st("bolted")],
    };
    const r = await scoped(0, () => caller().workspaceEvent(bulk));
    expect(r).toMatchObject({
      version: 2,
      applied: 80,
      unchanged: 10,
      skipped: [],
      replayed: false,
    });
    expect(await rows(0, "SELECT id FROM model_workspace_events")).toHaveLength(
      90
    );
    expect(await scoped(0, () => caller().workspaceEvent(bulk))).toEqual({
      version: 2,
    });
    expect(await rows(0, "SELECT id FROM model_workspace_events")).toHaveLength(
      90
    );
    expect(
      await scoped(0, () =>
        caller().workspaceEvent({ ...bulk, requestId: randomUUID() })
      )
    ).toMatchObject({ version: 2, applied: 0, unchanged: 90 });
    const state = await rows(
      0,
      "SELECT JSON_EXTRACT(state,'$.stages') AS stages FROM model_workspace_pieces"
    );
    expect(state).toHaveLength(30);
    for (const row of state) {
      const s =
        typeof row.stages === "string" ? JSON.parse(row.stages) : row.stages;
      expect(s).toMatchObject({ delivered: true, erected: true, bolted: true });
    }
    const stale = [
      { ...pieces[0], fingerprint: "changed" },
      ...pieces.slice(1, 3),
    ];
    expect(
      await scoped(0, () =>
        caller().workspaceEvent({
          projectId: 1,
          requestId: randomUUID(),
          expectedVersion: 0,
          bulk: true,
          pieces: stale,
          action: st("welded"),
        })
      )
    ).toMatchObject({ applied: 2, skipped: [pieces[0].key] });
    await expect(
      scoped(0, () =>
        caller().workspaceEvent({
          ...bulk,
          requestId: randomUUID(),
          moreStages: [st("delivered")],
        })
      )
    ).rejects.toThrow("once per save");
    // Without bulk mode the original strict contract holds.
    await expect(
      scoped(0, () =>
        caller().workspaceEvent({
          projectId: 1,
          requestId: randomUUID(),
          expectedVersion: 0,
          pieces: pieces.slice(0, 1),
          action: st("inspected"),
        })
      )
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      scoped(0, () =>
        caller().workspaceEvent({
          projectId: 1,
          requestId: randomUUID(),
          expectedVersion: 3,
          pieces,
          action: st("inspected"),
          moreStages: [st("welded")],
        })
      )
    ).rejects.toThrow("bulk save");
  }, 60000);
  it("serializes concurrent writes and retries durable receipt after reconnect without duplicates", async () => {
    const guid = "0000000000000000000001";
    await pools[0].query(
      "INSERT INTO model_imports(id,projectId,name,format,fileName,fileKey,sizeBytes,sha256,status) VALUES(1,1,'IFC','ifc','a.ifc','a',1,REPEAT('a',64),'ready')"
    );
    await pools[0].query(
      "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(1,1,?,'IFCBEAM','Beam',8)",
      [guid]
    );
    const { loadImportedPieces } = await import("./modelImports");
    const piece = await scoped(0, async () => {
      const d = await db();
      return (await loadImportedPieces(d, 1, [guid]))[0];
    });
    const input = {
      projectId: 1,
      requestId: randomUUID(),
      expectedVersion: 0,
      pieces: [{ key: piece.key, fingerprint: piece.fingerprint }],
      action,
    };
    const outcomes = await Promise.allSettled([
      scoped(0, () => caller().workspaceEvent(input)),
      scoped(0, () =>
        caller().workspaceEvent({ ...input, requestId: randomUUID() })
      ),
    ]);
    expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
    // Winning input can be either; retrieve persisted request and replay its identical payload.
    const receipt = (
      await rows(0, "SELECT requestId FROM model_workspace_receipts")
    )[0];
    input.requestId = receipt.requestId;
    await closeTenantDatabases();
    expect(await scoped(0, () => caller().workspaceEvent(input))).toEqual({
      version: 1,
    });
    expect(await rows(0, "SELECT id FROM model_workspace_events")).toHaveLength(
      1
    );
    await expect(
      scoped(0, () =>
        caller().workspaceEvent({
          ...input,
          action: { ...action, done: false },
        })
      )
    ).rejects.toThrow("different inputs");
    const frozen = await scoped(0, () =>
      caller().workspaceHistory({ projectId: 1 })
    );
    await scoped(0, () =>
      caller().workspaceEvent({
        ...input,
        requestId: randomUUID(),
        expectedVersion: 1,
      })
    );
    expect(
      (
        await scoped(0, () =>
          caller().workspaceHistory({
            projectId: 1,
            throughId: frozen.throughId,
          })
        )
      ).events
    ).toHaveLength(1);
  });
});
