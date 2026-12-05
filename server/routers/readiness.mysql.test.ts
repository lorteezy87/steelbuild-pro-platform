import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { readFileSync, readdirSync } from "node:fs";

// No database mock: DATABASE_URL is pointed at a fresh, named test database before anything connects.
const state = vi.hoisted(() => ({ d: null as any, readOnly: false }));
vi.mock("../services/calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../services/calendars")>()),
  orgToday: async () => "2026-01-05",
}));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    requireJobModule: async (
      _ctx: unknown,
      _projectId: number,
      privilege?: string
    ) => {
      if (privilege && state.readOnly)
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `Missing privilege: ${privilege}`,
        });
      return {};
    },
  };
});
import { readinessRouter } from "./readiness";
import { tasksRouter } from "./tasks";
import { recomputeProject } from "../services/recompute";
import { loadReadiness } from "../services/readiness";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)(
  "schedule readiness against real MySQL",
  () => {
    const name = `keystone_ready_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const api = readinessRouter.createCaller({
      user: {
        id: 7,
        name: "Nick",
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
    const taskRow = async (id: number) =>
      (
        (await pool.query(
          "SELECT startDate, finishDate, driver, isCritical FROM tasks WHERE id = ?",
          [id]
        )) as any
      )[0][0];
    const day = (v: unknown) =>
      v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);

    beforeAll(async () => {
      admin = mysql.createPool(url!);
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      pool = mysql.createPool({
        uri: uri.toString(),
        connectionLimit: 4,
        dateStrings: true,
      });
      process.env.DATABASE_URL = uri.toString();
      state.d = await (await import("../db")).db();
      for (const file of readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort()) {
        for (const statement of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(s => s.trim()))
          await pool.query(statement);
      }
    }, 60_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      state.readOnly = false;
      for (const table of [
        "task_gates",
        "readiness_records",
        "task_dependencies",
        "tasks",
        "deliveries",
        // Written as the tests run; under the job since 0039.
        "activities",
        "project_snapshots",
        "projects",
      ])
        await pool.query(`DELETE FROM ${table}`);
      // 2026-01-05 is a Monday. Two jobs, so cross-job checks have somewhere to point.
      await pool.query(
        "INSERT INTO projects(id,workspaceId,code,name,state,startDate) VALUES(1,1,'26-006','Harbor','active','2026-01-05'),(2,1,'25-014','Madison','active','2026-01-05')"
      );
      await pool.query(
        "INSERT INTO tasks(id,projectId,name,kind,durationDays,sortOrder) VALUES(11,1,'Fabricate',  'task',3,10),(12,1,'Erect Stair 2','task',2,20),(21,2,'Other job','task',1,10)"
      );
      await pool.query(
        "INSERT INTO task_dependencies(predecessorId,successorId,type,lagDays) VALUES(11,12,'FS',0)"
      );
      await pool.query(
        "INSERT INTO deliveries(id,projectId,loadNumber,description,status,promisedDate) VALUES(5,1,'004','Stair 2 stringers','scheduled','2026-01-20'),(6,2,'001','Other job load','scheduled','2026-02-01')"
      );
      await recomputeProject(1);
    });

    it("an open gate holds the task until the work day after its forecast, and releases it when complete", async () => {
      expect(await taskRow(12)).toMatchObject({ driver: "pred:11:FS:0" });
      expect(day((await taskRow(12)).startDate)).toBe("2026-01-08");

      const { id } = await api.create({
        projectId: 1,
        kind: "material",
        ref: "Stair 2 stringers",
        status: "pending",
        forecastDate: "2026-01-16",
        linkType: "none",
        taskIds: [12],
      });
      let row = await taskRow(12);
      expect(day(row.startDate)).toBe("2026-01-19"); // Friday forecast, Monday start
      expect(row).toMatchObject({ driver: `gate:${id}` });
      expect((await api.list({ projectId: 1 })).records).toMatchObject([
        {
          id,
          kind: "material",
          status: "pending",
          forecastDate: "2026-01-16",
          taskIds: [12],
          source: "entered",
        },
      ]);

      // Forecast slips a week: the task follows.
      await api.update({
        id,
        kind: "material",
        ref: "Stair 2 stringers",
        status: "pending",
        forecastDate: "2026-01-23",
        linkType: "none",
      });
      expect(day((await taskRow(12)).startDate)).toBe("2026-01-26");

      // Received: the hold is gone, an actual date is stamped, logic drives again.
      await api.update({
        id,
        kind: "material",
        ref: "Stair 2 stringers",
        status: "complete",
        forecastDate: "2026-01-23",
        linkType: "none",
      });
      row = await taskRow(12);
      expect(day(row.startDate)).toBe("2026-01-08");
      expect(row.driver).toBe("pred:11:FS:0");
      expect((await api.list({ projectId: 1 })).records[0]).toMatchObject({
        status: "complete",
        actualDate: "2026-01-05",
      });
    });

    it("a linked record follows the delivery it points at", async () => {
      const { id } = await api.create({
        projectId: 1,
        kind: "material",
        ref: "Load 004",
        status: "open",
        linkType: "delivery",
        linkId: 5,
        taskIds: [12],
      });
      expect((await api.list({ projectId: 1 })).records[0]).toMatchObject({
        id,
        status: "pending",
        forecastDate: "2026-01-20",
        source: "linked",
        linkLabel: "Load 004 · Stair 2 stringers",
      });
      expect(day((await taskRow(12)).startDate)).toBe("2026-01-21");

      await pool.query(
        "UPDATE deliveries SET status='received', receivedDate='2026-01-07' WHERE id=5"
      );
      await recomputeProject(1); // the deliveries screen does this on every change
      expect((await api.list({ projectId: 1 })).records[0]).toMatchObject({
        status: "complete",
        actualDate: "2026-01-07",
      });
      expect(day((await taskRow(12)).startDate)).toBe("2026-01-08");

      // Options offered for linking are this job's only.
      expect(
        (await api.linkOptions({ projectId: 1, type: "delivery" })).map(
          o => o.id
        )
      ).toEqual([5]);
    });

    it("gates can be set from the task or from the record, and go away with either", async () => {
      const a = await api.create({
        projectId: 1,
        kind: "drawing",
        ref: "Stair 2 shops",
        status: "pending",
        forecastDate: "2026-01-12",
        linkType: "none",
      });
      const b = await api.create({
        projectId: 1,
        kind: "site",
        ref: "Slab cured",
        status: "open",
        linkType: "none",
      });
      await api.setTaskGates({ taskId: 12, recordIds: [a.id, b.id, a.id] });
      expect(
        (await loadReadiness(state.d, 1)).byTask
          .get(12)!
          .map(r => r.id)
          .sort()
      ).toEqual([a.id, b.id].sort());
      await api.setRecordTasks({ id: b.id, taskIds: [11] });
      const ready = await loadReadiness(state.d, 1);
      expect(ready.byTask.get(11)!.map(r => r.id)).toEqual([b.id]);
      expect(ready.byTask.get(12)!.map(r => r.id)).toEqual([a.id]);
      await api.remove({ id: a.id });
      expect((await loadReadiness(state.d, 1)).byTask.get(12)).toBeUndefined();
      expect(
        (
          (await pool.query(
            "SELECT COUNT(*) n FROM task_gates WHERE recordId = ?",
            [a.id]
          )) as any
        )[0][0].n
      ).toBe(0);
    });

    it("sets a task's predecessors in one step and refuses a bad set whole", async () => {
      const tasksApi = tasksRouter.createCaller({
        user: {
          id: 7,
          name: "Nick",
          isActive: true,
          accessType: "full",
          role: "user",
        },
        req: { headers: {} },
      } as any);
      await pool.query(
        "INSERT INTO tasks(id,projectId,name,kind,durationDays,sortOrder) VALUES(13,1,'Detail','task',2,30)"
      );
      const deps = async () =>
        (
          (await pool.query(
            "SELECT predecessorId p, type t, lagDays l FROM task_dependencies WHERE successorId = 13 ORDER BY predecessorId"
          )) as any
        )[0].map((r: any) => `${r.p}${r.t}${r.l}`);
      expect(
        (
          await tasksApi.setPredecessors({
            taskId: 13,
            preds: [
              { predecessorId: 11, type: "FS", lagDays: 0 },
              { predecessorId: 12, type: "SS", lagDays: 2 },
            ],
          })
        ).previous
      ).toEqual([]);
      expect(await deps()).toEqual(["11FS0", "12SS2"]);
      expect(day((await taskRow(13)).startDate)).toBe("2026-01-12"); // Erect starts 1/8; SS+2 work days

      // Replacing returns what was there (for undo) and leaves nothing behind.
      expect(
        (
          await tasksApi.setPredecessors({
            taskId: 13,
            preds: [{ predecessorId: 12, type: "FS", lagDays: 0 }],
          })
        ).previous
      ).toHaveLength(2);
      expect(await deps()).toEqual(["12FS0"]);

      // A loop (12 already follows 11; making 11 follow 13 closes it), another job's task, or itself: refused, links unchanged.
      await expect(
        tasksApi.setPredecessors({
          taskId: 11,
          preds: [{ predecessorId: 13, type: "FS", lagDays: 0 }],
        })
      ).rejects.toThrow(/loop/);
      await expect(
        tasksApi.setPredecessors({
          taskId: 13,
          preds: [{ predecessorId: 21, type: "FS", lagDays: 0 }],
        })
      ).rejects.toThrow(/not on this job/);
      await expect(
        tasksApi.setPredecessors({
          taskId: 13,
          preds: [{ predecessorId: 13, type: "FS", lagDays: 0 }],
        })
      ).rejects.toThrow(/itself/);
      expect(await deps()).toEqual(["12FS0"]);
      await tasksApi.setPredecessors({ taskId: 13, preds: [] });
      expect(await deps()).toEqual([]);
    });

    it("inserts a steel package: summary, linked tasks and a site gate on Erection", async () => {
      const tasksApi = tasksRouter.createCaller({
        user: {
          id: 7,
          name: "Nick",
          isActive: true,
          accessType: "full",
          role: "user",
        },
        req: { headers: {} },
      } as any);
      const made = await tasksApi.insertPackage({
        projectId: 1,
        seq: "Seq 3",
        area: "Stair 2",
        joists: false,
      });
      expect(made.taskIds).toHaveLength(12);
      const rows = (
        (await pool.query(
          "SELECT id, name, parentId, isSummary, kind, startDate, finishDate, driver FROM tasks WHERE id = ? OR parentId = ? ORDER BY sortOrder",
          [made.summaryId, made.summaryId]
        )) as any
      )[0];
      expect(rows.find((r: any) => r.id === made.summaryId)).toMatchObject({
        name: "Seq 3 – Stair 2",
        isSummary: 1,
        parentId: null,
      });
      expect(
        rows
          .filter((r: any) => r.parentId === made.summaryId)
          .map((r: any) => r.name)
          .slice(0, 3)
      ).toEqual([
        "Detailing Seq 3",
        "Shops submitted Seq 3",
        "EOR / Architect review Seq 3",
      ]);
      const n = (
        (await pool.query(
          "SELECT COUNT(*) n FROM task_dependencies WHERE successorId IN (?)",
          [made.taskIds]
        )) as any
      )[0][0].n;
      expect(n).toBe(12);
      // Detailing starts at the job start; everything after is driven by logic, so Erection is weeks later.
      const erection = rows.find((r: any) => r.name === "Erection Seq 3");
      expect(
        day(rows.find((r: any) => r.name === "Detailing Seq 3").startDate)
      ).toBe("2026-01-05");
      expect(day(erection.startDate) > "2026-03-01").toBe(true);
      expect(erection.driver).toMatch(/^pred:/);
      const ready = await loadReadiness(state.d, 1);
      expect(
        ready.byTask
          .get(erection.id)!
          .map(r => [r.kind, r.status, r.forecastDate])
      ).toEqual([["site", "open", null]]);
    });

    it("refuses links, tasks and records from another job, summary rows, and edits without the right", async () => {
      await expect(
        api.create({
          projectId: 1,
          kind: "material",
          ref: "x",
          status: "open",
          linkType: "delivery",
          linkId: 6,
        })
      ).rejects.toThrow(/not on this job/);
      await expect(
        api.create({
          projectId: 1,
          kind: "material",
          ref: "x",
          status: "open",
          linkType: "delivery",
        })
      ).rejects.toThrow(/Choose the record to link/);
      await expect(
        api.create({
          projectId: 1,
          kind: "material",
          ref: "x",
          status: "open",
          linkType: "none",
          taskIds: [21],
        })
      ).rejects.toThrow(/not on this job/);
      const other = await api.create({
        projectId: 2,
        kind: "site",
        ref: "Other",
        status: "open",
        linkType: "none",
      });
      await expect(
        api.setTaskGates({ taskId: 12, recordIds: [other.id] })
      ).rejects.toThrow(/not on this job/);
      await pool.query("UPDATE tasks SET isSummary = 1 WHERE id = 11");
      await expect(
        api.setTaskGates({ taskId: 11, recordIds: [] })
      ).rejects.toThrow(/not on a summary row/);
      await expect(
        api.create({
          projectId: 1,
          kind: "weather" as any,
          ref: "x",
          status: "open",
          linkType: "none",
        })
      ).rejects.toThrow();
      state.readOnly = true;
      await expect(
        api.create({
          projectId: 1,
          kind: "site",
          ref: "x",
          status: "open",
          linkType: "none",
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(api.remove({ id: other.id })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect((await api.list({ projectId: 1 })).records).toEqual([]); // viewing is still allowed
    });
  }
);
