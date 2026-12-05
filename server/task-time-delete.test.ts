import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({
  tasks: new Map<number, any>(),
  entries: [] as any[],
  crew: [] as any[],
  progress: [] as any[],
  report: {} as any,
  locks: new Map<number, Promise<void>>(),
  log: [] as string[],
  committed: [] as string[],
  nextId: 100,
  nextTx: 0,
  pause: null as null | (() => Promise<void>),
  attempted: null as null | (() => void),
  failOn: "",
  emit: vi.fn(),
  activity: vi.fn(),
  recompute: vi.fn(),
}));
vi.mock("./bootstrap", () => ({
  ensureBootstrap: async () => {},
  getSetting: async () => ({}),
}));
vi.mock("./security/guard", () => ({
  requireJobModule: async () => ({}),
  hasPriv: async () => true,
  requirePriv: vi.fn(),
  resetSec: vi.fn(),
  sec: async () => ({
    projectWorkspace: new Map([
      [7, 1],
      [8, 1],
    ]),
    assigneeProjectIds: new Set(),
  }),
  visibleProjects: vi.fn(),
  financialChecker: vi.fn(),
  hasJobModuleAccess: () => true,
}));
vi.mock("./security/access", () => ({
  effectivePrivileges: () => new Set(["project.view"]),
  applicableRoleIds: () => [],
}));
vi.mock("./services/calendars", () => ({
  orgToday: async () => "2026-11-08",
  getCalendar: vi.fn(),
}));
vi.mock("./services/customFields", () => ({
  getDefs: vi.fn(),
  getValues: vi.fn(),
  maskFinancial: vi.fn(),
  saveValues: vi.fn(),
}));
vi.mock("./services/recompute", () => ({
  recomputeWithDownstream: h.recompute,
  recomputeProject: h.recompute,
}));
vi.mock("./services/events", () => ({
  emit: h.emit,
  logActivity: h.activity,
  notify: vi.fn(),
  follow: vi.fn(),
}));
vi.mock("./db", () => ({
  db: async () => {
    const scoped = (await import("./transactionContext")).scopedTransaction();
    if (scoped) return scoped;
    function client(
      txId = 0,
      state?: {
        tasks: Map<number, any>;
        entries: any[];
        report: any;
        deleted: Set<number>;
        writes: string[];
        release: (() => void)[];
        held: Set<number>;
      }
    ) {
      const taskRows = () =>
        [...h.tasks.values()]
          .filter(t => !state?.deleted.has(t.id))
          .map(t => state?.tasks.get(t.id) ?? t);
      const rowsFor = (name: string, params: any[], condition: string) => {
        if (name === "tasks")
          return taskRows()
            .filter(t =>
              condition.includes("`parentId`")
                ? params.includes(t.parentId)
                : condition.includes("`projectId`")
                  ? params.includes(t.projectId)
                  : params.includes(t.id)
            )
            .map(t => structuredClone(t));
        if (name === "time_entries") {
          const rows = [...h.entries, ...(state?.entries ?? [])];
          return rows.filter(e =>
            condition.includes("`taskId`")
              ? params.includes(e.taskId)
              : params.includes(e.userId)
          );
        }
        if (name === "users") return [{ id: 9, costRate: 10, billRate: 20 }];
        if (name === "daily_reports")
          return [structuredClone(state?.report ?? h.report)];
        if (name === "daily_report_crew") return structuredClone(h.crew);
        if (name === "daily_report_progress")
          return structuredClone(h.progress);
        if (name === "time_codes")
          return [{ id: 1, name: "Regular", multiplier: 1, billable: true }];
        return [];
      };
      const record = (kind: string, name: string) => {
        if (!state) throw new Error("Write outside transaction: " + name);
        h.log.push(`${txId}:${kind}:${name}`);
        if (h.failOn === name) throw new Error("Injected DB failure: " + name);
        state.writes.push(`${kind}:${name}`);
      };
      const d: any = {
        select: () => ({
          from: (table: any) => {
            const name = getTableName(table);
            let params: any[] = [],
              condition = "",
              order = "";
            const query: any = {
              where: (sql: any) => {
                const q = new MySqlDialect().sqlToQuery(sql);
                params = q.params;
                condition = q.sql;
                return query;
              },
              limit: () => query,
              orderBy: (...clauses: any[]) => {
                order = clauses
                  .map(c => new MySqlDialect().sqlToQuery(c).sql)
                  .join(",");
                return query;
              },
              for: async (kind: string) => {
                const expectedLock = name === "settings" ? "share" : "update";
                if (!state || kind !== expectedLock)
                  throw new Error(
                    `Expected transactional FOR ${expectedLock.toUpperCase()} on ${name}`
                  );
                if (name === "tasks") {
                  expect(order).toContain("`id` asc");
                  const ids = condition.includes("`parentId`")
                    ? rowsFor(name, params, condition)
                        .map((t: any) => t.id)
                        .sort((a: number, b: number) => a - b)
                    : condition.includes("`projectId`")
                      ? taskRows()
                          .filter(t => params.includes(t.projectId))
                          .map(t => t.id)
                          .sort((a, b) => a - b)
                      : [...new Set(params as number[])].sort((a, b) => a - b);
                  h.log.push(`${txId}:attempt:tasks:${ids.join(",")}`);
                  h.attempted?.();
                  for (const id of ids) {
                    if (state.held.has(id)) continue;
                    const previous = h.locks.get(id) ?? Promise.resolve();
                    let release!: () => void;
                    const held = new Promise<void>(r => {
                      release = r;
                    });
                    h.locks.set(
                      id,
                      previous.then(() => held)
                    );
                    await previous;
                    state.held.add(id);
                    state.release.push(release);
                  }
                  h.log.push(`${txId}:lock:tasks:${ids.join(",")}`);
                  const pause = h.pause;
                  h.pause = null;
                  if (pause) await pause();
                } else h.log.push(`${txId}:lock:${name}`);
                return rowsFor(name, params, condition);
              },
              then: (resolve: any, reject: any) =>
                Promise.resolve(rowsFor(name, params, condition)).then(
                  resolve,
                  reject
                ),
            };
            return query;
          },
        }),
        insert: (table: any) => ({
          values: (values: any) => ({
            $returningId: async () => {
              const name = getTableName(table);
              record("insert", name);
              const id = h.nextId++;
              if (name === "time_entries")
                state!.entries.push({ ...values, id });
              return [{ id }];
            },
          }),
        }),
        delete: (table: any) => ({
          where: async (sql: any) => {
            const name = getTableName(table);
            record("delete", name);
            if (name === "tasks")
              for (const id of new MySqlDialect().sqlToQuery(sql).params)
                state!.deleted.add(Number(id));
            return [{ affectedRows: 1 }];
          },
        }),
        update: (table: any) => ({
          set: (patch: any) => ({
            where: async (sql: any) => {
              const name = getTableName(table);
              record("update", name);
              if (name === "daily_reports")
                state!.report = { ...h.report, ...patch };
              if (name === "tasks")
                for (const id of new MySqlDialect().sqlToQuery(sql).params) {
                  const current = taskRows().find(t => t.id === id);
                  if (current)
                    state!.tasks.set(Number(id), { ...current, ...patch });
                }
              return [{ affectedRows: 1 }];
            },
          }),
        }),
        transaction: async (fn: any) => {
          const id = ++h.nextTx;
          const local = {
            tasks: new Map(),
            entries: [],
            report: undefined,
            deleted: new Set<number>(),
            writes: [],
            release: [] as (() => void)[],
            held: new Set<number>(),
          };
          h.log.push(`${id}:begin`);
          try {
            const result = await fn(client(id, local));
            for (const [key, value] of local.tasks) h.tasks.set(key, value);
            for (const key of local.deleted) h.tasks.delete(key);
            h.entries.push(...local.entries);
            if (local.report) h.report = local.report;
            h.committed.push(...local.writes);
            h.log.push(`${id}:commit`);
            return result;
          } catch (error) {
            h.log.push(`${id}:rollback`);
            throw error;
          } finally {
            for (const release of local.release) release();
          }
        },
      };
      return d;
    }
    return client();
  },
}));
import { tasksRouter } from "./routers/tasks";
import { timeRouter } from "./routers/time";
import { dailyReportsRouter } from "./routers/dailyReports";
const context = () =>
  ({
    user: { id: 9, isActive: true, accessType: "full" },
    quiet: true,
    req: {},
  }) as never;
const tasks = () => tasksRouter.createCaller(context());
const time = () => timeRouter.createCaller(context());
const daily = () => dailyReportsRouter.createCaller(context());
const row = (taskId: number | null = 1, projectId = 7) => ({
  projectId,
  taskId,
  timeCodeId: 1,
  hours: [1, 0, 0, 0, 0, 0, 0],
});
const save = (rows = [row()]) =>
  time().saveWeek({ weekStart: "2026-11-09", rows });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.clearAllMocks();
  h.tasks = new Map(
    [1, 2, 3, 4].map(id => [
      id,
      {
        id,
        projectId: 7,
        parentId: id === 2 ? 1 : id === 3 ? 2 : null,
        name: `Task ${id}`,
        erectedTons: 0,
        erectedPieces: 0,
        actualStart: null,
        kind: "task",
        plannedTons: 0,
        status: "not_started",
      },
    ])
  );
  h.entries = [];
  h.crew = [{ userId: 9, taskId: 1, stHours: 2, otHours: 1 }];
  h.progress = [];
  h.report = {
    id: 20,
    projectId: 7,
    reportDate: "2026-11-09",
    status: "submitted",
    revision: 3,
    createdBy: 9,
    foremanId: 9,
  };
  h.locks = new Map();
  h.log = [];
  h.committed = [];
  h.nextId = 100;
  h.nextTx = 0;
  h.pause = null;
  h.attempted = null;
  h.failOn = "";
});

describe("Task/time referential locking (mock DB only)", () => {
  it("counts booked child time under task locks and rolls back without deleting anything", async () => {
    h.entries = [{ id: 90, taskId: 2, projectId: 7 }];
    await expect(tasks().delete({ id: 1 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        "1 time entry is booked to this task (or its subtasks) — move it to another task before deleting",
    });
    expect(h.tasks.size).toBe(4);
    expect(h.entries).toHaveLength(1);
    expect(h.committed).toEqual([]);
    expect(h.log).toEqual([
      "1:begin",
      "1:attempt:tasks:1,2,3,4",
      "1:lock:tasks:1,2,3,4",
      "1:attempt:tasks:1,2,3",
      "1:lock:tasks:1,2,3",
      "1:lock:production_events",
      "1:lock:daily_report_progress",
      "1:lock:production_events",
      "1:lock:time_entries",
      "1:rollback",
    ]);
  });
  // Drawing sheets, deliveries and other soft links to a task are cleared by the database (ON DELETE SET NULL).
  it("deletes dependencies, assignments, checklist, custom fields and tasks in one transaction", async () => {
    await expect(tasks().delete({ id: 1 })).resolves.toEqual({
      ok: true,
      deleted: 3,
    });
    expect(h.committed).toEqual([
      "delete:task_dependencies",
      "delete:task_assignments",
      "delete:checklist_items",
      "delete:task_gates",
      "delete:sequence_releases",
      "delete:custom_field_values",
      "delete:tasks",
    ]);
    expect([...h.tasks.keys()]).toEqual([4]);
  });
  it("rolls back all deletion changes on a late dependent-write failure", async () => {
    h.failOn = "tasks";
    await expect(tasks().delete({ id: 1 })).rejects.toThrow(
      "Injected DB failure"
    );
    expect(h.tasks.size).toBe(4);
    expect(h.committed).toEqual([]);
    expect(h.emit).not.toHaveBeenCalled();
  });
  it.each(["delete", "save"])(
    "controlled concurrent %s-first interleaving has one winner and no orphan",
    async first => {
      const held = deferred(),
        release = deferred(),
        secondAttempt = deferred();
      h.pause = async () => {
        held.resolve();
        await release.promise;
      };
      const firstPromise =
        first === "delete" ? tasks().delete({ id: 1 }) : save();
      await held.promise;
      h.attempted = secondAttempt.resolve;
      const secondPromise =
        first === "delete" ? save() : tasks().delete({ id: 1 });
      await secondAttempt.promise;
      release.resolve();
      const settled = await Promise.allSettled([firstPromise, secondPromise]);
      expect(settled[0].status).toBe("fulfilled");
      expect(settled[1].status).toBe("rejected");
      const loser = settled[1] as PromiseRejectedResult;
      expect(loser.reason).toMatchObject({
        code: "BAD_REQUEST",
        message:
          first === "delete"
            ? "This task was deleted — pick another task"
            : "1 time entry is booked to this task (or its subtasks) — move it to another task before deleting",
      });
      expect(h.entries.every(e => !e.taskId || h.tasks.has(e.taskId))).toBe(
        true
      );
      expect(h.entries).toHaveLength(first === "save" ? 1 : 0);
      expect(h.tasks.has(1)).toBe(first === "save");
    }
  );
  it("revalidates every input task before replacing any timesheet entries", async () => {
    h.tasks.delete(2);
    await expect(save([row(1), row(2)])).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "This task was deleted — pick another task",
    });
    expect(h.entries).toEqual([]);
    expect(h.committed).toEqual([]);
    expect(h.emit).not.toHaveBeenCalled();
    expect(h.log.some(x => x.includes("lock:time_entries"))).toBe(false);
  });
  it("rejects a same-ID task that no longer belongs to the selected project under the lock", async () => {
    h.tasks.get(1).projectId = 8;
    await expect(save()).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Task does not belong to the selected job",
    });
    expect(h.committed).toEqual([]);
  });
  it("retains job-level time without task IDs and validates/locks tasks before entry updates", async () => {
    await expect(save([row(null)])).resolves.toEqual({ saved: 1 });
    expect(h.entries[0].taskId).toBeNull();
    h.entries = [
      {
        id: 95,
        userId: 9,
        projectId: 7,
        taskId: 1,
        timeCodeId: 1,
        entryDate: "2026-11-09",
        source: "timesheet",
        state: "saved",
        hours: 1,
      },
    ];
    await expect(save()).resolves.toEqual({ saved: 1 });
    const logs = h.log.filter(x => x.startsWith("2:"));
    expect(logs.indexOf("2:lock:tasks:1")).toBeLessThan(
      logs.indexOf("2:lock:time_entries")
    );
    expect(h.committed).toContain("update:time_entries");
  });
});

describe("Daily report task-linked time writer (mock DB only)", () => {
  it.each(["delete", "daily"])(
    "controlled concurrent %s-first daily posting/deletion has one winner without orphans",
    async first => {
      h.crew = [{ userId: 9, taskId: 1, stHours: 1, otHours: 0 }];
      const held = deferred(),
        release = deferred(),
        secondAttempt = deferred();
      h.pause = async () => {
        held.resolve();
        await release.promise;
      };
      const firstPromise =
        first === "delete"
          ? tasks().delete({ id: 1 })
          : daily().approve({ id: 20, expectedRevision: 3 });
      await held.promise;
      h.attempted = secondAttempt.resolve;
      const secondPromise =
        first === "delete"
          ? daily().approve({ id: 20, expectedRevision: 3 })
          : tasks().delete({ id: 1 });
      await secondAttempt.promise;
      release.resolve();
      const settled = await Promise.allSettled([firstPromise, secondPromise]);
      expect(settled[0].status).toBe("fulfilled");
      expect(settled[1].status).toBe("rejected");
      expect((settled[1] as PromiseRejectedResult).reason).toMatchObject({
        code: "BAD_REQUEST",
        message:
          first === "delete"
            ? "This task was deleted — pick another task"
            : "1 time entry is booked to this task (or its subtasks) — move it to another task before deleting",
      });
      expect(h.entries.every(e => h.tasks.has(e.taskId))).toBe(true);
      expect(h.entries).toHaveLength(first === "daily" ? 1 : 0);
      expect(h.report.status).toBe(
        first === "daily" ? "approved" : "submitted"
      );
    }
  );
  it.each(["missing", "foreign"])(
    "rejects %s crew task before any partial posting or approval",
    async mode => {
      h.crew.push({ userId: 9, taskId: 2, stHours: 1, otHours: 0 });
      if (mode === "missing") h.tasks.delete(2);
      else h.tasks.get(2).projectId = 8;
      await expect(
        daily().approve({ id: 20, expectedRevision: 3 })
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message:
          mode === "missing"
            ? "This task was deleted — pick another task"
            : "Task does not belong to the selected job",
      });
      expect(h.report.status).toBe("submitted");
      expect(h.entries).toEqual([]);
      expect(h.committed).toEqual([]);
      expect(h.emit).not.toHaveBeenCalled();
    }
  );
  it("posts regular/overtime and progress atomically, then emits events only after commit", async () => {
    h.progress = [{ id: 25, taskId: 4, tons: 3, pieces: 2 }];
    h.emit.mockImplementation(() => {
      expect(h.log).toContain("1:commit");
    });
    await expect(
      daily().approve({ id: 20, expectedRevision: 3 })
    ).resolves.toEqual({ ok: true });
    expect(h.entries.map(e => e.hours)).toEqual([2, 1]);
    expect(h.report.status).toBe("approved");
    expect(h.tasks.get(4).erectedTons).toBe(3);
    expect(h.tasks.get(4).erectedPieces).toBe(2);
    expect(h.log.filter(x => x.includes(":lock:tasks:"))).toEqual([
      "1:lock:tasks:1,4",
      "1:lock:tasks:",
    ]);
    expect(h.log.indexOf("1:lock:tasks:1,4")).toBeLessThan(
      h.log.indexOf("1:insert:time_entries")
    );
  });
  it("rolls back posted time and progress if report status write fails", async () => {
    h.failOn = "daily_reports";
    h.progress = [{ id: 25, taskId: 4, tons: 3, pieces: 2 }];
    await expect(
      daily().approve({ id: 20, expectedRevision: 3 })
    ).rejects.toThrow("Injected DB failure");
    expect(h.entries).toEqual([]);
    expect(h.report.status).toBe("submitted");
    expect(h.tasks.get(4).erectedTons).toBe(0);
    expect(h.committed).toEqual([]);
    expect(h.emit).not.toHaveBeenCalled();
  });
});
