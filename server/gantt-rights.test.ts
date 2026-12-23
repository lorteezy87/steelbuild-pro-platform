import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const h = vi.hoisted(() => ({
  task: {} as Record<string, unknown>,
  lockedTask: null as Record<string, unknown> | null,
  nodes: [] as { id: number; parentId: number | null }[],
  bookings: [] as { taskId: number }[],
  grants: new Set<string>(),
  writes: vi.fn(),
  deletes: vi.fn(),
  lock: vi.fn(),
  transaction: vi.fn(),
  recompute: vi.fn(),
  activity: vi.fn(),
  emit: vi.fn(),
  access: vi.fn(),
}));
vi.mock("./bootstrap", () => ({ ensureBootstrap: async () => {} }));
vi.mock("./db", () => ({
  db: async () => {
    const d: any = {
      select: (fields?: unknown) => ({
        from: (table: any) => {
          let params: unknown[] = [],
            limited = false,
            conditionSql = "";
          const name = getTableName(table);
          const rows = () =>
            name === "time_entries"
              ? h.bookings.filter(t => params.includes(t.taskId))
              : name === "projects"
                ? [{ id: 7, calendarId: 1 }]
                : !fields
                  ? [structuredClone(h.task)]
                  : limited
                    ? h.nodes.filter(t => t.parentId === params[0]).slice(0, 1)
                    : h.nodes;
          const query: any = {
            where: (condition: any) => {
              const compiled = new MySqlDialect().sqlToQuery(condition);
              params = compiled.params;
              conditionSql = compiled.sql;
              return query;
            },
            limit: () => {
              limited = true;
              return query;
            },
            orderBy: () => query,
            for: async (kind: string) => {
              h.lock(kind);
              return name === "tasks" && fields
                ? h.nodes
                    .filter(
                      t =>
                        conditionSql.includes("`projectId`") ||
                        params.includes(t.id)
                    )
                    .map(t => ({ ...t, projectId: h.task.projectId }))
                : ["production_events", "daily_report_progress"].includes(name)
                  ? []
                  : name === "time_entries"
                    ? rows()
                    : [structuredClone(h.lockedTask ?? h.task)];
            },
            then: (resolve: any, reject: any) =>
              Promise.resolve(rows()).then(resolve, reject),
          };
          return query;
        },
      }),
      update: () => ({
        set: (patch: unknown) => ({
          where: async () => {
            h.writes(patch);
            Object.assign(h.task, h.lockedTask ?? {}, patch);
            h.lockedTask = null;
            return [{ affectedRows: 1 }];
          },
        }),
      }),
      delete: (table: any) => ({
        where: async () => {
          h.deletes(getTableName(table));
          return [{ affectedRows: 1 }];
        },
      }),
      transaction: async (fn: any) => {
        h.transaction();
        return fn(d);
      },
    };
    return d;
  },
}));
vi.mock("./security/guard", () => ({
  requireJobModule: async (
    _ctx: unknown,
    projectId: number,
    privilege?: string
  ) => {
    h.access(projectId, privilege);
    if (privilege && !h.grants.has(privilege))
      throw new TRPCError({ code: "FORBIDDEN", message: "Missing task right" });
    return {};
  },
  hasPriv: async (_ctx: unknown, privilege: string) => h.grants.has(privilege),
  requirePriv: vi.fn(),
  resetSec: vi.fn(),
  sec: vi.fn(),
  visibleProjects: vi.fn(),
  hasJobModuleAccess: vi.fn(),
  financialChecker: vi.fn(),
}));
vi.mock("./services/calendars", () => ({
  orgToday: async () => "2026-11-08",
  getCalendar: async () => ({
    nextWorkDay: (s: string) => s,
    addWorkDays: () => "2026-11-13",
    workDaysBetween: () => 6,
  }),
}));
vi.mock("./services/readiness", () => ({
  loadReadiness: async () => ({
    records: [],
    byTask: new Map(),
    taskIdsByRecord: new Map(),
  }),
}));
vi.mock("./services/recompute", () => ({
  recomputeWithDownstream: async (id: number) => h.recompute(id),
}));
vi.mock("./services/events", () => ({
  logActivity: async (...args: unknown[]) => h.activity(...args),
  emit: async (...args: unknown[]) => h.emit(...args),
  follow: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("./services/customFields", () => ({
  deleteValues: vi.fn(),
  getDefs: vi.fn(),
  getValues: vi.fn(),
  maskFinancial: vi.fn(),
  saveValues: vi.fn(),
}));
import { tasksRouter } from "./routers/tasks";
const caller = () =>
  tasksRouter.createCaller({
    user: { id: 9, isActive: true, accessType: "full" },
    req: {},
  } as never);
beforeEach(() => {
  vi.clearAllMocks();
  h.grants = new Set(["task.progress"]);
  h.lockedTask = null;
  h.nodes = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: null },
  ];
  h.bookings = [];
  h.task = {
    id: 1,
    projectId: 7,
    name: "Erect columns",
    kind: "task",
    status: "not_started",
    percentComplete: 0,
    startDate: "2026-11-06",
    finishDate: "2026-11-12",
    durationDays: 4,
    actualStart: null,
    actualFinish: null,
    schedulingMode: "auto",
    constraintType: "asap",
    constraintDate: null,
  };
});
describe("Gantt uses existing task update rights and recomputation (mock DB only)", () => {
  it("progress-only users can update % and activity is logged with actual/status rules", async () => {
    await caller().update({ id: 1, percentComplete: 25 });
    expect(h.access).toHaveBeenCalledWith(7, "task.progress");
    expect(h.writes).toHaveBeenCalledWith({
      percentComplete: 25,
      status: "in_progress",
      actualStart: "2026-11-06",
    });
    expect(h.recompute).toHaveBeenCalledWith(7);
    expect(h.activity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entityId: 1, projectId: 7, action: "status" })
    );
    expect(h.emit).toHaveBeenCalled();
  });
  it.each([
    { name: "Rename" },
    { durationDays: 2 },
    { startDate: "2026-11-09" },
    { finishDate: "2026-11-14" },
    { constraintType: "snet", constraintDate: "2026-11-09" },
  ])("rejects edit-only fields for a progress-only caller: %o", async patch => {
    await expect(caller().update({ id: 1, ...patch })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(h.writes).not.toHaveBeenCalled();
    expect(h.recompute).not.toHaveBeenCalled();
  });
  it("does not grant edit rights by bundling a progress field with a name", async () => {
    await expect(
      caller().update({ id: 1, name: "Unauthorized", percentComplete: 25 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).not.toHaveBeenCalled();
  });
  it("task.edit users can update all schedule fields through the existing engine", async () => {
    h.grants = new Set(["task.edit"]);
    await caller().update({
      id: 1,
      name: "New name",
      durationDays: 6,
      constraintType: "snet",
      constraintDate: "2026-11-09",
    });
    expect(h.access).toHaveBeenCalledWith(7, "task.edit");
    expect(h.writes).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "New name",
        durationDays: 6,
        constraintType: "snet",
      })
    );
    expect(h.recompute).toHaveBeenCalledWith(7);
  });
  it("task.edit is sufficient for percent without a separate progress grant", async () => {
    h.grants = new Set(["task.edit"]);
    await caller().update({ id: 1, percentComplete: 100 });
    expect(h.access).toHaveBeenCalledWith(7, "task.edit");
    expect(h.writes).toHaveBeenCalledWith(
      expect.objectContaining({
        percentComplete: 100,
        status: "done",
        actualFinish: "2026-11-08",
      })
    );
  });
  it("users without either right cannot write progress", async () => {
    h.grants.clear();
    await expect(
      caller().update({ id: 1, percentComplete: 25 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.writes).not.toHaveBeenCalled();
  });
  it("takes the target job from the loaded task rather than client-sent job IDs", async () => {
    h.task.projectId = 456;
    await caller().update({ id: 1, percentComplete: 10 });
    expect(h.access).toHaveBeenCalledWith(456, "task.progress");
    expect(h.recompute).toHaveBeenCalledWith(456);
  });
});
describe("Atomic field-level expectations (mock SELECT FOR UPDATE)", () => {
  beforeEach(() => {
    h.grants = new Set(["task.edit"]);
  });
  it.each([
    {
      name: "Mine",
      expect: { name: "Erect columns" },
      changed: { name: "Theirs" },
    },
    {
      durationDays: 5,
      expect: { durationDays: 4 },
      changed: { durationDays: 7 },
    },
    {
      startDate: "2026-11-09",
      expect: { startDate: "2026-11-06" },
      changed: { startDate: "2026-11-10" },
    },
    {
      finishDate: "2026-11-13",
      expect: { finishDate: "2026-11-12" },
      changed: { finishDate: "2026-11-14" },
    },
    {
      percentComplete: 25,
      expect: { percentComplete: 0 },
      changed: { percentComplete: 80 },
    },
    {
      constraintType: "snet",
      constraintDate: "2026-11-09",
      expect: { startDate: "2026-11-06" },
      changed: { startDate: "2026-11-10" },
    },
    {
      durationDays: 5,
      expect: { finishDate: "2026-11-12" },
      changed: { finishDate: "2026-11-14" },
    },
  ])(
    "rejects stale edited field under the lock: %o",
    async ({ changed, ...patch }) => {
      h.lockedTask = { ...h.task, ...changed };
      await expect(caller().update({ id: 1, ...patch })).rejects.toMatchObject({
        code: "CONFLICT",
        message: "Changed by someone else — reload to see the latest",
      });
      expect(h.transaction).toHaveBeenCalledOnce();
      expect(h.lock).toHaveBeenCalledWith("update");
      expect(h.writes).not.toHaveBeenCalled();
      expect(h.activity).not.toHaveBeenCalled();
      expect(h.recompute).not.toHaveBeenCalled();
    }
  );
  it("ignores expectations for fields not being edited and scheduler changes on consecutive edits", async () => {
    h.lockedTask = {
      ...h.task,
      startDate: "2026-11-10",
      finishDate: "2026-11-18",
      percentComplete: 10,
    };
    await caller().update({
      id: 1,
      name: "First",
      expect: {
        name: "Erect columns",
        startDate: "2026-11-06",
        percentComplete: 0,
      },
    });
    h.lockedTask = { ...h.task, finishDate: "2026-11-19" };
    await caller().update({ id: 1, name: "Second", expect: { name: "First" } });
    expect(h.writes).toHaveBeenCalledTimes(2);
    expect(h.writes.mock.calls[0][0]).toEqual({ name: "First" }); // expect is never written to the DB.
  });
  it("keeps old callers compatible and allows explicit overwrite without expect", async () => {
    h.lockedTask = { ...h.task, name: "Theirs" };
    await caller().update({ id: 1, name: "Mine" });
    expect(h.writes).toHaveBeenCalledWith({ name: "Mine" });
  });
  it("compares nullable dates exactly", async () => {
    h.task.startDate = null;
    await caller().update({
      id: 1,
      startDate: "2026-11-09",
      expect: { startDate: null },
    });
    // An automatic task's start is written where the scheduler reads it, or the next recalculation would undo it.
    expect(h.writes).toHaveBeenCalledWith({
      constraintType: "snet",
      constraintDate: "2026-11-09",
    });
  });
  it("uses locked progress state for status and actual rules instead of a stale pre-lock read", async () => {
    h.grants = new Set(["task.progress"]);
    h.lockedTask = {
      ...h.task,
      actualStart: "2026-11-05",
      status: "in_progress",
    };
    await caller().update({
      id: 1,
      percentComplete: 25,
      expect: { percentComplete: 0 },
    });
    expect(h.writes).toHaveBeenCalledWith({ percentComplete: 25 });
  });
});
describe("Schedule activity and booked-time deletion (mock DB only)", () => {
  beforeEach(() => {
    h.grants = new Set(["task.edit"]);
  });
  it.each([
    { name: "New name" },
    { startDate: "2026-11-09" },
    { finishDate: "2026-11-13" },
    { durationDays: 5 },
    { constraintType: "snet", constraintDate: "2026-11-09" },
  ])("logs each schedule field edit: %o", async patch => {
    await caller().update({ id: 1, ...patch });
    expect(h.activity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        entityType: "task",
        entityId: 1,
        action: "update",
        summary: expect.stringContaining("→"),
      })
    );
  });
  it("does not log a no-op name edit", async () => {
    await caller().update({
      id: 1,
      name: "Erect columns",
      expect: { name: "Erect columns" },
    });
    expect(h.activity).not.toHaveBeenCalled();
  });
  it.each(["auto", "manual"])(
    "logs %s moveDates using existing calendar and recomputation",
    async schedulingMode => {
      h.nodes = [];
      h.task.schedulingMode = schedulingMode;
      await caller().moveDates({
        id: 1,
        startDate: "2026-11-09",
        durationDays: 5,
      });
      expect(h.activity).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          action: "move",
          summary: expect.stringContaining("2026-11-09"),
        })
      );
      expect(h.recompute).toHaveBeenCalledWith(7);
    }
  );
  it("blocks time booked to a grandchild before deleting any data and reports the count", async () => {
    h.bookings = [{ taskId: 1 }, { taskId: 3 }, { taskId: 3 }, { taskId: 4 }];
    await expect(caller().delete({ id: 1 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        "3 time entries are booked to this task (or its subtasks) — move them to another task before deleting",
    });
    expect(h.deletes).not.toHaveBeenCalled();
    expect(h.recompute).not.toHaveBeenCalled();
  });
  it("keeps existing deletion behavior when only unrelated tasks have time (expenses have no taskId)", async () => {
    h.bookings = [{ taskId: 4 }];
    await expect(caller().delete({ id: 1 })).resolves.toEqual({
      ok: true,
      deleted: 3,
    });
    expect(h.deletes.mock.calls.map(c => c[0])).toEqual([
      "task_dependencies",
      "task_assignments",
      "checklist_items",
      "task_gates",
      "sequence_releases",
      "custom_field_values",
      "tasks",
    ]);
    expect(h.transaction).toHaveBeenCalledOnce();
    // Two task locks, active production, report progress, kept production history, booked time.
    expect(h.lock).toHaveBeenCalledTimes(6);
    expect(h.activity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "delete" })
    );
  });
  it("checks deletion rights before inspecting bookings", async () => {
    h.grants = new Set(["task.progress"]);
    await expect(caller().delete({ id: 1 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(h.deletes).not.toHaveBeenCalled();
  });
});
