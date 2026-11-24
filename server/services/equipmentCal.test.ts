import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  requireJobModule: vi.fn(),
  logActivity: vi.fn(),
  visible: [10],
}));
vi.mock("../db", () => ({ db: mocks.db }));
vi.mock("../security/guard", () => ({
  sec: vi.fn(async () => ({ isAdmin: false, accessType: "full" })),
  visibleProjects: vi.fn(async () => mocks.visible),
  hasJobModuleAccess: vi.fn(() => true),
  requireJobModule: mocks.requireJobModule,
}));
vi.mock("../security/access", () => ({
  can: vi.fn((_security, _privilege, projectId) => projectId === 10),
}));
vi.mock("./calendars", () => ({ orgToday: vi.fn(async () => "2026-11-07") }));
vi.mock("./events", () => ({ logActivity: mocks.logActivity }));
import { calendar, removeBooking, saveBooking } from "./equipmentCal";
import { equipment, equipmentBookings } from "../../drizzle/schema";
import type { User } from "../../drizzle/schema";
const ctx = {
  user: {
    id: 1,
    role: "user",
    isActive: true,
    accessType: "full",
    name: "Planner",
  } as User,
  req: {},
};
const version = new Date("2026-11-07T12:00:00Z");
const booking = (patch: Record<string, unknown> = {}) => ({
  id: 5,
  equipmentId: 7,
  projectId: 10,
  taskId: null,
  startDate: "2026-11-02",
  endDate: "2026-11-05",
  status: "planned",
  operator: "Operator",
  notes: "Notes",
  createdBy: 1,
  createdAt: version,
  updatedAt: version,
  ...patch,
});
const unit = {
  id: 7,
  name: "Crane A",
  type: "crane",
  capacity: "100 tons",
  ownership: "rented",
  vendor: "Crane vendor",
  isActive: true,
};
const job = { id: 10, code: "J10", name: "West job" };
const input = {
  equipmentId: 7,
  projectId: 10,
  startDate: "2026-11-03",
  endDate: "2026-11-04",
  status: "confirmed" as const,
};
function fakeDb(selectResults: unknown[][]) {
  const results = [...selectResults];
  const locks: unknown[] = [];
  const writes: { kind: string; values?: Record<string, unknown> }[] = [];
  let nextTable: unknown;
  const fake: any = {
    select: vi.fn(() => {
      const chain: any = {};
      for (const method of [
        "where",
        "orderBy",
        "limit",
        "leftJoin",
        "innerJoin",
      ])
        chain[method] = () => chain;
      chain.from = (table: unknown) => {
        nextTable = table;
        return chain;
      };
      chain.for = () => {
        locks.push(nextTable);
        return chain;
      };
      chain.then = (
        resolve: (value: unknown) => void,
        reject: (reason: unknown) => void
      ) => {
        if (!results.length)
          return reject(new Error("Unexpected database read"));
        return resolve(results.shift());
      };
      return chain;
    }),
    transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(fake)),
    insert: vi.fn(() => ({
      values: (values: Record<string, unknown>) => {
        writes.push({ kind: "insert", values });
        return { $returningId: async () => [{ id: 99 }] };
      },
    })),
    update: vi.fn(() => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          writes.push({ kind: "update", values });
          return [{ affectedRows: 1 }];
        },
      }),
    })),
    delete: vi.fn(() => ({
      where: async () => {
        writes.push({ kind: "delete" });
        return [{ affectedRows: 1 }];
      },
    })),
  };
  mocks.db.mockResolvedValue(fake);
  return { fake, locks, writes, results };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.visible = [10];
  mocks.requireJobModule.mockResolvedValue({});
  mocks.logActivity.mockResolvedValue(undefined);
});
describe("booking conflict writes", () => {
  it("refuses an unacknowledged conflict without any write", async () => {
    const db = fakeDb([[unit], [job], [booking()], [job]]);
    const result = await saveBooking(ctx, input);
    expect(result.saved).toBe(false);
    expect(result.conflicts).toHaveLength(1);
    expect(db.writes).toEqual([]);
    expect(db.locks).toEqual([equipment, equipmentBookings]);
    expect(mocks.logActivity).not.toHaveBeenCalled();
  });
  it("saves only after explicit acknowledgement and rechecks under unit lock", async () => {
    const db = fakeDb([[unit], [job], [booking()], [job]]);
    const result = await saveBooking(ctx, {
      ...input,
      acknowledgeConflicts: true,
    });
    expect(result.saved).toBe(true);
    expect(result.id).toBe(99);
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].values?.createdBy).toBe(ctx.user.id);
    expect(db.locks[0]).toBe(equipment);
    expect(mocks.logActivity).toHaveBeenCalled();
  });
  it("masks inaccessible job details in server-returned conflicts", async () => {
    fakeDb([
      [unit],
      [job],
      [
        booking({
          projectId: 20,
          notes: "SECRET",
          operator: "SECRET OPERATOR",
        }),
      ],
    ]);
    const result = await saveBooking(ctx, input);
    expect(result.conflicts[0]).toMatchObject({
      jobLabel: "Booked — other job",
      projectId: null,
      taskId: null,
      operator: null,
      notes: null,
      createdBy: null,
      updatedAt: null,
    });
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("allows a released overlap without an acknowledgement", async () => {
    const db = fakeDb([[unit], [job], [booking({ status: "released" })]]);
    const result = await saveBooking(ctx, input);
    expect(result.saved).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(db.writes).toHaveLength(1);
  });
  it("rejects an inactive unit before inserting", async () => {
    const db = fakeDb([[{ ...unit, isActive: false }]]);
    await expect(saveBooking(ctx, input)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(db.writes).toEqual([]);
  });
  it("rejects a task from another job", async () => {
    const db = fakeDb([[unit], [job], [{ projectId: 20 }]]);
    await expect(
      saveBooking(ctx, { ...input, taskId: 25 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.writes).toEqual([]);
  });
});
describe("booking concurrency and ownership", () => {
  it("rejects a stale edit before checking or writing new values", async () => {
    const old = booking();
    const current = booking({ updatedAt: new Date(version.getTime() + 1000) });
    const db = fakeDb([[old], [unit], [current]]);
    await expect(
      saveBooking(ctx, {
        ...input,
        id: 5,
        expectedUpdatedAt: version.toISOString(),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.writes).toEqual([]);
  });
  it("advances the second-resolution version even for rapid edits", async () => {
    const future = new Date("2099-01-01T00:00:00Z");
    const current = booking({ updatedAt: future });
    const db = fakeDb([[current], [unit], [current], [job], [current]]);
    await saveBooking(ctx, {
      ...input,
      id: 5,
      expectedUpdatedAt: future.toISOString(),
    });
    expect(db.writes[0].kind).toBe("update");
    expect(db.writes[0].values?.updatedAt).toEqual(
      new Date(future.getTime() + 1000)
    );
    expect(db.fake.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "read committed",
    });
  });
  it("requires edit access to the existing job as well as the new job", async () => {
    const db = fakeDb([[booking({ projectId: 20 })]]);
    mocks.requireJobModule.mockImplementation(async (_ctx, projectId) => {
      if (projectId === 20)
        throw Object.assign(new Error("Forbidden"), { code: "FORBIDDEN" });
    });
    await expect(
      saveBooking(ctx, {
        ...input,
        id: 5,
        expectedUpdatedAt: version.toISOString(),
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.writes).toEqual([]);
  });
  it("rejects an edit whose equipment or job changed while acquiring locks", async () => {
    const db = fakeDb([[booking()], [unit], [booking({ equipmentId: 8 })]]);
    await expect(
      saveBooking(ctx, {
        ...input,
        id: 5,
        expectedUpdatedAt: version.toISOString(),
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.writes).toEqual([]);
  });
  it("rejects a stale deletion", async () => {
    const db = fakeDb([
      [booking()],
      [unit],
      [booking({ updatedAt: new Date(version.getTime() + 1000) })],
    ]);
    await expect(
      removeBooking(ctx, { id: 5, expectedUpdatedAt: version.toISOString() })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.writes).toEqual([]);
  });
  it("locks the unit and version-checks deletion before removing the booking", async () => {
    const db = fakeDb([[booking()], [unit], [booking()]]);
    expect(
      await removeBooking(ctx, {
        id: 5,
        expectedUpdatedAt: version.toISOString(),
      })
    ).toEqual({ ok: true });
    expect(db.locks).toEqual([equipment, equipmentBookings]);
    expect(db.writes).toEqual([{ kind: "delete" }]);
  });
});
describe("equipment calendar visibility", () => {
  it("returns occupied hidden-job dates but no private details or hours", async () => {
    fakeDb([
      [unit],
      [job],
      [
        booking(),
        booking({
          id: 6,
          projectId: 20,
          notes: "SECRET",
          operator: "SECRET OPERATOR",
        }),
      ],
      [],
    ]);
    const result = await calendar(ctx, {
      from: "2026-11-02",
      to: "2026-11-08",
    });
    const hidden = result.bookings.find(row => row.id === 6)!;
    expect(hidden).toMatchObject({
      projectId: null,
      notes: null,
      operator: null,
      canEdit: false,
      hours: null,
      conflict: true,
      jobLabel: "Booked — other job",
    });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(result.conflicts).toHaveLength(1);
  });
  it("rejects a client-supplied inaccessible job filter", async () => {
    const db = fakeDb([]);
    await expect(
      calendar(ctx, { from: "2026-11-02", to: "2026-11-08", projectId: 20 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.fake.select).not.toHaveBeenCalled();
  });
  it("returns unbooked past-day reports even without any bookings", async () => {
    fakeDb([
      [unit],
      [job],
      [],
      [
        {
          reportId: 15,
          projectId: 10,
          equipmentId: 7,
          reportDate: "2026-11-03",
          operatingHours: 5,
          standbyHours: 1,
        },
      ],
    ]);
    const result = await calendar(ctx, {
      from: "2026-11-02",
      to: "2026-11-08",
    });
    expect(result.bookings).toEqual([]);
    expect(result.unbookedHours).toEqual([
      {
        reportId: 15,
        projectId: 10,
        equipmentId: 7,
        date: "2026-11-03",
        jobLabel: "J10 · West job",
        operatingHours: 5,
        standbyHours: 1,
      },
    ]);
  });
});
