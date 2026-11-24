import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  reportSchedules,
  reportSnapshots,
  reports,
  users,
  reportScheduleRuns,
  reportScheduleReceipts,
  notifications,
  settings,
} from "../../../drizzle/schema";
import { scheduleEditRevision } from "./scheduleRevision";

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  settings: vi.fn(),
  security: vi.fn(),
  run: vi.fn(),
  assertSource: vi.fn(),
  notify: vi.fn(),
  prefs: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("../../db", () => ({ db: mocks.db }));
vi.mock("../../bootstrap", () => ({ getSetting: mocks.settings }));
vi.mock("../../security/guard", () => ({
  loadSecurity: mocks.security,
  invalidateRoleCache: mocks.invalidate,
}));
vi.mock("../prefs", () => ({ loadPrefsFor: mocks.prefs }));
vi.mock("../reports", () => ({
  runReport: mocks.run,
  assertReportSourceAccess: mocks.assertSource,
}));
import { canReceiveReport, runReportSchedules } from "../reportSchedules";

const dialect = new MySqlDialect();
const now = new Date("2026-11-08T01:02:03.987Z");
const oldDue = new Date("2026-11-07T13:00:00Z");
const owner = () => ({
  id: 1,
  isActive: true,
  accessType: "full",
  role: "user",
});
let schedule: any,
  report: any,
  recipients: any[],
  snapshots: any[],
  writes: any[],
  calls: string[];
let runs: any[], receipts: any[], notices: any[], sidecars: any[];

function comparable(v: any) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(v))
    return new Date(v.replace(" ", "T") + "Z").getTime();
  return v;
}
function matches(row: any, predicate: any) {
  if (!predicate) return true;
  const query = dialect.sqlToQuery(predicate);
  const comparisons = [
    ...query.sql.matchAll(/`[^`]+`\.`([^`]+)` (<=|<|=) \?/g),
  ];
  return comparisons.every((m, i) => {
    const a = comparable(row[m[1]]),
      b = comparable(query.params[i]);
    return m[2] === "=" ? a === b : m[2] === "<=" ? a <= b : a < b;
  });
}
function source(table: any): any[] {
  return table === reportSchedules
    ? [schedule]
    : table === reports
      ? report
        ? [report]
        : []
      : table === users
        ? recipients
        : table === reportScheduleRuns
          ? runs
          : table === reportScheduleReceipts
            ? receipts
            : table === notifications
              ? notices
              : table === settings
                ? sidecars
                : snapshots;
}
function fakeDb() {
  let queue = Promise.resolve();
  const store: any = {
    execute: async () => [[{ seconds: Math.floor(now.getTime() / 1000) }]],
    select: () => {
      let table: any,
        predicate: any,
        limit = Infinity,
        ordered = false;
      const query: any = {
        from(t: any) {
          table = t;
          return query;
        },
        where(p: any) {
          predicate = p;
          return query;
        },
        limit(n: number) {
          limit = n;
          return query;
        },
        orderBy() {
          ordered = true;
          return query;
        },
        for() {
          return query;
        },
        then(resolve: any, reject: any) {
          let found = source(table)
            .filter(row => matches(row, predicate))
            .map(row => ({ ...row }));
          if (ordered) found = found.sort((a, b) => b.id - a.id);
          return Promise.resolve(found.slice(0, limit)).then(resolve, reject);
        },
      };
      return query;
    },
    update: (table: any) => ({
      set: (values: any) => ({
        where: async (predicate: any) => {
          const found = source(table).filter(row => matches(row, predicate));
          writes.push({ values, predicate, affectedRows: found.length });
          for (const row of found) Object.assign(row, values);
          return [{ affectedRows: found.length }];
        },
      }),
    }),
    insert: (table: any) => ({
      values: (value: any) => {
        const insert = async () => {
          if (table === notifications)
            await mocks.notify([value.userId], value);
          const target = source(table),
            id = target.length + 1;
          target.push({
            status: "pending",
            ...value,
            id,
            createdAt: new Date(now),
          });
          if (table === reportSnapshots) calls.push(`snapshot:${value.userId}`);
          return [{ id }];
        };
        return {
          $returningId: insert,
          then: (resolve: any, reject: any) => insert().then(resolve, reject),
        };
      },
    }),
    delete: () => ({ where: async () => [{ affectedRows: 0 }] }),
    transaction: (fn: any) => {
      const work = queue.then(async () => {
        const before = [snapshots, notices, sidecars, runs, receipts].map(a =>
          a.map(r => ({ ...r }))
        );
        const oldSchedule = { ...schedule };
        try {
          return await fn(store);
        } catch (error) {
          [snapshots, notices, sidecars, runs, receipts] = before;
          Object.assign(schedule, oldSchedule);
          throw error;
        }
      });
      queue = work.then(
        () => undefined,
        () => undefined
      );
      return work;
    },
  };
  return store;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  schedule = {
    id: 10,
    reportId: 20,
    ownerId: 1,
    frequency: "weekly",
    dayOfWeek: 6,
    dayOfMonth: null,
    hour: 6,
    recipientIds: [1, 2],
    params: { projectIds: [2], from: "2026-11-01", to: "2026-11-07" },
    isActive: true,
    nextRunAt: oldDue,
    lastRunAt: null,
    lastError: null,
  };
  schedule.updatedAt = new Date("2026-11-07T13:00:00Z");
  report = {
    id: 20,
    ownerId: 1,
    isShared: true,
    name: "Weekly",
    config: {
      source: "jobs",
      output: "table",
      columns: ["budget"],
      filters: [],
    },
  };
  recipients = [owner(), { ...owner(), id: 2 }];
  snapshots = [];
  writes = [];
  calls = [];
  runs = [];
  receipts = [];
  notices = [];
  sidecars = [];
  mocks.prefs.mockResolvedValue(new Map());
  mocks.db.mockResolvedValue(fakeDb());
  mocks.settings.mockResolvedValue({ timezone: "America/Phoenix" });
  mocks.security.mockImplementation(async user => ({
    userId: user.id,
    isAdmin: user.role === "admin",
  }));
  mocks.assertSource.mockImplementation(() => undefined);
  mocks.run.mockImplementation(async (security: any) => {
    calls.push(`run:${security.userId}`);
    return {
      output: "table",
      columns: [
        { key: "budget", label: "Budget", type: "currency", financial: true },
      ],
      rows: [{ budget: security.userId === 1 ? 100 : null }],
      totalRows: 1,
      truncated: false,
    };
  });
  mocks.notify.mockImplementation(async ids => {
    calls.push(`notify:${ids[0]}`);
    return ids;
  });
});
afterEach(() => vi.useRealTimers());

describe("scheduled report permissions", () => {
  it("rejects inactive, passive and private-report nonowners, accepting shared recipients and admins", () => {
    const privateReport = { ownerId: 1, isShared: false };
    expect(canReceiveReport(owner(), privateReport)).toBe(true);
    expect(canReceiveReport({ ...owner(), id: 2 }, privateReport)).toBe(false);
    expect(
      canReceiveReport({ ...owner(), id: 2, role: "admin" }, privateReport)
    ).toBe(true);
    expect(
      canReceiveReport(
        { ...owner(), id: 2 },
        { ...privateReport, isShared: true }
      )
    ).toBe(true);
    expect(
      canReceiveReport({ ...owner(), isActive: false }, privateReport)
    ).toBe(false);
    expect(
      canReceiveReport({ ...owner(), accessType: "passive" }, privateReport)
    ).toBe(false);
    expect(canReceiveReport(undefined, privateReport)).toBe(false);
  });
});
describe("claim → run → snapshot → notify → lastError lifecycle", () => {
  it("uses an atomic strictly increasing whole-second revision for same-second edits", () => {
    expect(dialect.sqlToQuery(scheduleEditRevision).sql).toBe(
      "greatest(current_timestamp(), timestampadd(second, 1, `report_schedules`.`updatedAt`))"
    );
  });
  it.each(["recipients", "params", "report", "identical"])(
    "invalidates in-flight delivery after an identical-timing %s edit",
    async change => {
      mocks.run.mockImplementationOnce(async () => {
        const due = schedule.nextRunAt.getTime(),
          lastRun = schedule.lastRunAt?.getTime();
        if (change === "recipients") schedule.recipientIds = [2];
        if (change === "params") schedule.params = { projectIds: [999] };
        if (change === "report") schedule.reportId = 21;
        // Model the atomic revision expression used by both save and toggle.
        schedule.updatedAt = new Date(
          Math.max(
            Math.floor(now.getTime() / 1000) * 1000,
            schedule.updatedAt.getTime() + 1000
          )
        );
        expect(schedule.nextRunAt.getTime()).toBe(due);
        expect(schedule.lastRunAt?.getTime()).toBe(lastRun);
        return {
          output: "table",
          columns: [],
          rows: [],
          totalRows: 0,
          truncated: false,
        };
      });
      await runReportSchedules();
      expect(snapshots).toEqual([]);
      expect(mocks.notify).not.toHaveBeenCalled();
      expect(mocks.run).toHaveBeenCalledTimes(1);
    }
  );
  it("a same-timing edit also prevents a stale generation error from overwriting the edit", async () => {
    mocks.run.mockImplementationOnce(async () => {
      schedule.updatedAt = new Date(schedule.updatedAt.getTime() + 1000);
      schedule.lastError = "new configuration";
      throw new Error("stale failure");
    });
    await runReportSchedules();
    expect(schedule.lastError).toBe("new configuration");
    expect(snapshots).toEqual([]);
  });
  it("runs independently with each recipient's security, stores masked money and notifies after snapshot", async () => {
    await runReportSchedules();
    expect(calls).toEqual([
      "run:1",
      "snapshot:1",
      "notify:1",
      "run:2",
      "snapshot:2",
      "notify:2",
    ]);
    expect(
      mocks.run.mock.calls.map(([s, config, params]) => [
        s.userId,
        config,
        params,
      ])
    ).toEqual([
      [1, report.config, schedule.params],
      [2, report.config, schedule.params],
    ]);
    expect(snapshots.map(s => [s.userId, s.result.rows[0].budget])).toEqual([
      [1, 100],
      [2, null],
    ]);
    expect(notices[1]).toMatchObject({
      userId: 2,
      title: "Weekly — weekly snapshot",
      link: "/reports/snapshots/2",
    });
    expect(sidecars).toHaveLength(2);
    expect(schedule.lastRunAt.toISOString()).toBe("2026-11-08T01:02:03.000Z");
    expect(schedule.lastError).toBeNull();
  });
  it("overlapping instances generate only one occurrence with one snapshot per recipient", async () => {
    await Promise.all([runReportSchedules(), runReportSchedules()]);
    expect(
      writes.filter(w => w.values.lastRunAt && w.affectedRows === 1)
    ).toHaveLength(1);
    expect(snapshots).toHaveLength(2);
    expect(mocks.run).toHaveBeenCalledTimes(2);
    expect(mocks.notify).toHaveBeenCalledTimes(2);
  });
  it("honors report notification preferences while retaining a durable snapshot receipt", async () => {
    mocks.prefs.mockResolvedValue(
      new Map([[1, { notifications: { events: { report: false } } }]])
    );
    await runReportSchedules();
    expect(snapshots).toHaveLength(2);
    expect(notices.map(n => n.userId)).toEqual([2]);
    expect(receipts.find(r => r.userId === 1)).toMatchObject({
      status: "delivered",
      notificationId: null,
    });
  });
  it("rejects a recipient security change during generation", async () => {
    mocks.run.mockImplementationOnce(async () => {
      mocks.security.mockImplementation(async user => ({
        userId: user.id,
        isAdmin: false,
        assignments: ["changed"],
      }));
      return {
        output: "table",
        columns: [],
        rows: [],
        totalRows: 0,
        truncated: false,
      };
    });
    await runReportSchedules();
    expect(snapshots.map(s => s.userId)).toEqual([2]);
    expect(schedule.lastError).toContain("Recipient permissions changed");
  });
  it("deduplicates chosen recipient IDs", async () => {
    schedule.recipientIds = [1, 1, 2, 2];
    await runReportSchedules();
    expect(snapshots.map(s => s.userId)).toEqual([1, 2]);
  });
  it("skips recipients who became inactive, passive, or lost private-report access", async () => {
    report.isShared = false;
    schedule.recipientIds = [1, 2, 3, 4];
    recipients.push(
      { ...owner(), id: 3, isActive: false },
      { ...owner(), id: 4, accessType: "passive" }
    );
    await runReportSchedules();
    expect(snapshots.map(s => s.userId)).toEqual([1]);
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(
      receipts.filter(r => r.status === "skipped").map(r => r.userId)
    ).toEqual([2, 3, 4]);
  });
  it("rolls back notification failure and retries only the incomplete recipient", async () => {
    mocks.notify.mockRejectedValueOnce(new Error("notification failed"));
    await runReportSchedules();
    expect(snapshots.map(s => s.userId)).toEqual([2]);
    expect(schedule.lastError).toContain("Recipient 1: notification failed");
    expect(schedule.nextRunAt).toEqual(oldDue);
    await runReportSchedules();
    expect(snapshots.map(s => s.userId)).toEqual([2, 1]);
    expect(notices).toHaveLength(2);
    expect(receipts).toHaveLength(2);
    expect(schedule.nextRunAt.getTime()).toBeGreaterThan(oldDue.getTime());
  });
  it("isolates recipient generation failure so other recipients still receive snapshots", async () => {
    mocks.run.mockRejectedValueOnce(new Error("financial privilege revoked"));
    await runReportSchedules();
    expect(snapshots.map(s => s.userId)).toEqual([2]);
    expect(schedule.lastError).toContain(
      "Recipient 1: financial privilege revoked"
    );
  });
  it("does not store or notify when a schedule is changed or paused during generation", async () => {
    mocks.run.mockImplementationOnce(async () => {
      schedule.isActive = false;
      return {
        output: "table",
        columns: [],
        rows: [],
        totalRows: 0,
        truncated: false,
      };
    });
    await runReportSchedules();
    expect(snapshots).toHaveLength(0);
    expect(mocks.notify).not.toHaveBeenCalled();
  });
  it("does not deliver to a recipient deactivated during generation", async () => {
    mocks.run.mockImplementationOnce(async () => {
      recipients[0].isActive = false;
      return {
        output: "table",
        columns: [],
        rows: [],
        totalRows: 0,
        truncated: false,
      };
    });
    await runReportSchedules();
    expect(snapshots).toHaveLength(0);
    expect(schedule.lastError).toContain(
      "Report access revoked while generating"
    );
  });
  it("does not let an old run's error overwrite a newly edited schedule", async () => {
    mocks.run.mockImplementationOnce(async () => {
      schedule.nextRunAt = new Date("2026-11-09T13:00:00Z");
      schedule.lastError = "new configuration";
      throw new Error("old run failed");
    });
    await runReportSchedules();
    expect(schedule.lastError).toBe("new configuration");
    expect(snapshots).toHaveLength(0);
  });
  it("invalid owners or owner source privileges stop generation and record a claimed error", async () => {
    mocks.assertSource.mockImplementationOnce(() => {
      throw new Error("bid.manage revoked");
    });
    await runReportSchedules();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(schedule.lastError).toContain("bid.manage revoked");
    expect(snapshots).toHaveLength(0);
  });
  it("missing reports produce a bounded error rather than recipient snapshots", async () => {
    report = null;
    await runReportSchedules();
    expect(schedule.lastError).toContain("Report no longer exists");
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
