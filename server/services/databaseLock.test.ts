import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  query: vi.fn(),
  destroy: vi.fn(),
  connect: vi.fn(),
  connection: undefined as any,
}));
vi.mock("mysql2/promise", () => ({
  default: { createConnection: mock.connect },
}));
import { withDatabaseLock, DatabaseLockLostError } from "./databaseLock";
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("DATABASE_URL", "mysql://fixture/isolated");
  mock.connection = Object.assign(new EventEmitter(), {
    query: mock.query,
    destroy: mock.destroy,
  });
  mock.connect.mockResolvedValue(mock.connection);
  mock.query.mockImplementation(async ({ sql }: { sql: string }) => {
    if (sql.includes("DATABASE()")) return [[{ dbName: "isolated" }]];
    if (sql.includes("GET_LOCK")) return [[{ acquired: 1 }]];
    if (sql.includes("IS_USED_LOCK")) return [[{ owner: 7, connectionId: 7 }]];
    return [[]];
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
describe("dedicated database lock ownership", () => {
  it("keeps ownership until work finishes then releases and destroys its private socket", async () => {
    await expect(
      withDatabaseLock("test", async signal => {
        expect(signal.aborted).toBe(false);
        expect(mock.destroy).not.toHaveBeenCalled();
        return 42;
      })
    ).resolves.toBe(42);
    expect(mock.connect).toHaveBeenCalledWith({
      uri: "mysql://fixture/isolated",
      connectTimeout: 10000,
    });
    expect(mock.query.mock.calls[1][0].sql).toContain("GET_LOCK");
    expect(mock.query.mock.calls[2][0].sql).toContain("RELEASE_LOCK");
    expect(mock.query.mock.calls[1][1][0]).toEqual(
      mock.query.mock.calls[2][1][0]
    );
    expect(mock.destroy).toHaveBeenCalledOnce();
  });
  it("preserves callback failure even when release also fails", async () => {
    const implementation = mock.query.getMockImplementation()!;
    mock.query.mockImplementation(async options => {
      if (options.sql.includes("RELEASE_LOCK")) throw Error("cleanup failed");
      return implementation(options);
    });
    await expect(
      withDatabaseLock("test", async () => {
        throw new Error("work failed");
      })
    ).rejects.toThrow("work failed");
    expect(mock.query.mock.calls[2][0].sql).toContain("RELEASE_LOCK");
    expect(mock.destroy).toHaveBeenCalledOnce();
  });
  it("does not run work when another worker holds the lock", async () => {
    mock.query
      .mockReset()
      .mockResolvedValueOnce([[{ dbName: "isolated" }]])
      .mockResolvedValueOnce([[{ acquired: 0 }]])
      .mockResolvedValue([[]]);
    const work = vi.fn();
    await withDatabaseLock("test", work);
    expect(work).not.toHaveBeenCalled();
    expect(mock.destroy).toHaveBeenCalledOnce();
  });
  it("reports socket loss through the signal and refuses successful ownership afterwards", async () => {
    await expect(
      withDatabaseLock("test", async signal => {
        mock.connection.emit("error", Error("injected connection loss"));
        expect(signal.aborted).toBe(true);
        return 42;
      })
    ).rejects.toBeInstanceOf(DatabaseLockLostError);
    expect(
      mock.query.mock.calls.some(([options]) =>
        options.sql.includes("RELEASE_LOCK")
      )
    ).toBe(false);
  });
  it("detects silent ownership loss with a bounded heartbeat and clears its timer", async () => {
    vi.useFakeTimers();
    await expect(
      withDatabaseLock("test", async signal => {
        mock.query.mockResolvedValueOnce([[{ owner: null, connectionId: 7 }]]);
        await vi.advanceTimersByTimeAsync(5000);
        expect(signal.aborted).toBe(true);
      })
    ).rejects.toBeInstanceOf(DatabaseLockLostError);
    expect(mock.query.mock.calls[2][0]).toEqual({
      sql: "SELECT IS_USED_LOCK(?) AS owner, CONNECTION_ID() AS connectionId",
      timeout: 5000,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds acquisition wait before opening a socket", async () => {
    await expect(withDatabaseLock("test", async () => {}, 61)).rejects.toThrow(
      "Lock wait"
    );
    expect(mock.connect).not.toHaveBeenCalled();
  });
});
