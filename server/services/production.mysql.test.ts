import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  captureProduction,
  voidProduction,
  type CaptureInput,
} from "./production";
import { productionCatalog } from "./productionCatalog";
const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)(
  "production bridge real MySQL and persisted IFC catalog",
  () => {
    let admin: Pool, pool: Pool, d: ReturnType<typeof drizzle>;
    const name = `keystone_bridge_test_${Date.now()}`;
    const key = "ifc:0000000000000000000001";
    let input: CaptureInput;
    const rows = async (sql: string) => (await pool.query(sql))[0] as any[];
    beforeAll(async () => {
      admin = mysql.createPool(url!);
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 8 });
      d = drizzle(pool);
      for (const file of readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort())
        for (const sql of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(s => s.trim()))
          await pool.query(sql);
    }, 120_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      for (const t of [
        "daily_report_progress",
        "production_events",
        "daily_reports",
        "model_import_elements",
        "model_imports",
        "tasks",
        "projects",
      ])
        await pool.query(`DELETE FROM ${t}`);
      await pool.query(
        "INSERT INTO projects(id,workspaceId,code,name) VALUES(1,1,'ONE','One'),(2,2,'TWO','Two')"
      );
      await pool.query(
        "INSERT INTO tasks(id,projectId,name,kind) VALUES(1,1,'S1','sequence'),(2,2,'S2','sequence')"
      );
      await pool.query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(1,1,'2026-11-09','draft'),(2,1,'2026-11-09','draft'),(3,2,'2026-11-09','draft')"
      );
      await pool.query(
        "INSERT INTO model_imports(id,projectId,name,format,fileName,fileKey,sizeBytes,sha256,status) VALUES(1,1,'IFC','ifc','a.ifc','projects/1/a.ifc',10,REPEAT('a',64),'ready')"
      );
      await pool.query(
        "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(1,1,'0000000000000000000001','IFCELEMENTASSEMBLY','Assembly 1',8),(1,1,'0000000000000000000002','IFCBEAM','Unknown member',NULL)"
      );
      const catalog = await d.transaction(tx =>
        productionCatalog(tx, 1, [key])
      );
      input = {
        projectId: 1,
        reportId: 1,
        taskId: 1,
        workDate: "2026-11-09",
        expectedRevision: 1,
        requestId: randomUUID(),
        pieces: [{ key, fingerprint: catalog.get(key)!.fingerprint }],
      };
    });
    it("captures frozen 8lb as .004 short tons and replays UUID exactly once", async () => {
      const a = await d.transaction(tx => captureProduction(tx, input, 7));
      const b = await d.transaction(tx => captureProduction(tx, input, 7));
      expect(b.ids).toEqual(a.ids);
      expect(b.replayed).toBe(true);
      expect(await rows("SELECT * FROM production_events")).toHaveLength(1);
      expect(
        (await rows("SELECT * FROM daily_report_progress"))[0]
      ).toMatchObject({ tons: 0.004, pieces: 1, posted: 0 });
      expect(
        (await rows("SELECT revision FROM daily_reports WHERE id=1"))[0]
          .revision
      ).toBe(2);
    });
    it("blocks the same piece under a new request and across reports even concurrently", async () => {
      const settled = await Promise.allSettled([
        d.transaction(tx => captureProduction(tx, input, 7)),
        d.transaction(tx =>
          captureProduction(
            tx,
            { ...input, reportId: 2, requestId: randomUUID() },
            8
          )
        ),
      ]);
      expect(settled.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(await rows("SELECT * FROM production_events")).toHaveLength(1);
    });
    it("rejects foreign job reports, sequences, fingerprints and another actor replay", async () => {
      await expect(
        d.transaction(tx => captureProduction(tx, { ...input, reportId: 3 }, 7))
      ).rejects.toThrow("another job");
      await expect(
        d.transaction(tx => captureProduction(tx, { ...input, taskId: 2 }, 7))
      ).rejects.toThrow("belonging");
      await expect(
        d.transaction(tx =>
          captureProduction(
            tx,
            { ...input, pieces: [{ key, fingerprint: "stale" }] },
            7
          )
        )
      ).rejects.toThrow("source changed");
      await d.transaction(tx => captureProduction(tx, input, 7));
      await expect(
        d.transaction(tx => captureProduction(tx, input, 8))
      ).rejects.toThrow("different inputs");
    });
    it("keeps unknown weight a distinct one-piece zero-ton contribution", async () => {
      const unknown = "ifc:0000000000000000000002";
      const catalog = await d.transaction(tx =>
        productionCatalog(tx, 1, [unknown])
      );
      await d.transaction(tx =>
        captureProduction(
          tx,
          {
            ...input,
            pieces: [
              { key: unknown, fingerprint: catalog.get(unknown)!.fingerprint },
            ],
          },
          7
        )
      );
      expect((await rows("SELECT * FROM production_events"))[0]).toMatchObject({
        weightLb: null,
        tons: 0,
        pieces: 1,
      });
      expect(
        (await rows("SELECT note FROM daily_report_progress"))[0].note
      ).toContain("[unknown-weight]");
    });
    it("rejects a new child committed while capture waits for the sequence task lock", async () => {
      const blocker = await pool.getConnection();
      await blocker.beginTransaction();
      await blocker.query("SELECT id FROM tasks WHERE id=1 FOR UPDATE");
      await blocker.query(
        "INSERT INTO tasks(id,projectId,parentId,name,kind) VALUES(4,1,1,'New child','task')"
      );
      const outcome = d
        .transaction(tx => captureProduction(tx, input, 7))
        .then(
          value => ({ value, error: null as unknown }),
          error => ({ value: null, error })
        );
      let waiting = false;
      try {
        for (let i = 0; i < 100; i++) {
          const [processes] = await admin.query<any[]>(
            "SELECT INFO FROM information_schema.PROCESSLIST WHERE DB=?",
            [name]
          );
          // The capture stops at its first locking read that the open transaction holds. With the job
          // and task foreign keys that can be the job row the new child points at, before the task row.
          waiting = processes.some(p => /for update/i.test(p.INFO ?? ""));
          if (waiting) break;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        expect(waiting).toBe(true); // Exercise the actual blocked interleaving, not just sequential validation.
        await blocker.commit();
      } finally {
        await blocker.rollback();
        blocker.release();
      }
      const result = await outcome;
      expect(result.error).toMatchObject({
        message: "Production must be captured to a leaf sequence",
      });
      expect(await rows("SELECT * FROM production_events")).toHaveLength(0);
    });
    it("keeps case-distinct IFC identities distinct under active uniqueness", async () => {
      await pool.query(
        "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(1,1,'000000000000000000000A','IFCBEAM','Case upper',8)"
      );
      // Existing imported index itself is case-insensitive; use separate import revisions to retain both GUID spellings.
      await pool.query(
        "INSERT INTO model_imports(id,projectId,name,format,fileName,fileKey,sizeBytes,sha256,status) VALUES(2,1,'IFC2','ifc','b.ifc','projects/1/b.ifc',10,REPEAT('b',64),'ready')"
      );
      await pool.query(
        "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(2,1,'000000000000000000000a','IFCBEAM','Case lower',8)"
      );
      const keys = ["ifc:000000000000000000000A", "ifc:000000000000000000000a"];
      const catalog = await d.transaction(tx => productionCatalog(tx, 1, keys));
      await d.transaction(tx =>
        captureProduction(
          tx,
          {
            ...input,
            pieces: keys.map(key => ({
              key,
              fingerprint: catalog.get(key)!.fingerprint,
            })),
          },
          7
        )
      );
      expect(await rows("SELECT * FROM production_events")).toHaveLength(2);
    });
    it("void requires draft state, preserves history, and permits an explicit new capture", async () => {
      const capture = await d.transaction(tx =>
        captureProduction(tx, input, 7)
      );
      const remove = {
        projectId: 1,
        reportId: 1,
        eventId: capture.ids[0],
        expectedRevision: 2,
        reason: "Wrong sequence",
      };
      await pool.query("UPDATE daily_reports SET status='approved' WHERE id=1");
      await expect(
        d.transaction(tx => voidProduction(tx, remove, 7))
      ).rejects.toThrow("Reopen");
      await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
      await d.transaction(tx => voidProduction(tx, remove, 7));
      expect((await rows("SELECT * FROM production_events"))[0]).toMatchObject({
        status: "void",
        activePieceKey: null,
      });
      expect(await rows("SELECT * FROM daily_report_progress")).toHaveLength(0);
      await d.transaction(tx =>
        captureProduction(
          tx,
          { ...input, reportId: 2, requestId: randomUUID() },
          7
        )
      );
      expect(await rows("SELECT * FROM production_events")).toHaveLength(2);
    });
  }
);
