import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn() }));
vi.mock("../db", () => ({ db: mocks.db }));
import { createDeliveryQueue, scheduleDeliveryAfterCommit } from "./queue";
import {
  scopedTransaction,
  withDatabaseTransaction,
} from "../transactionContext";
import { currentTenant, runWithTenant, type Tenant } from "../tenancy";
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
beforeEach(() => {
  mocks.db.mockResolvedValue({
    transaction: async (fn: Function) => fn({ transactionMarker: true }),
  });
});
it("bounds all immediate queue work to four active plus 100 waiting; overflow stays durable", async () => {
  const queue = createDeliveryQueue();
  let active = 0,
    maxActive = 0,
    completed = 0;
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  // Rows stand for already committed outbox records; offering never removes or acknowledges one.
  const durable = Array.from({ length: 120 }, (_, id) => ({
    id,
    status: "pending",
  }));
  const accepted = durable.map(row =>
    queue.offer(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await gate;
      row.status = "success";
      active--;
      completed++;
    })
  );
  await tick();
  expect(queue.state()).toEqual({ active: 4, waiting: 100 });
  expect(accepted.filter(Boolean)).toHaveLength(104);
  expect(durable.filter(row => row.status === "pending")).toHaveLength(120);
  release();
  await tick();
  await tick();
  expect(maxActive).toBe(4);
  expect(completed).toBe(104);
  expect(durable.filter(row => row.status === "pending")).toHaveLength(16);
});
it("rollback never offers transport; commit scheduling returns without awaiting slow transport", async () => {
  const transport = vi.fn(async () => {});
  await expect(
    withDatabaseTransaction(async () => {
      await scheduleDeliveryAfterCommit(transport);
      throw new Error("rollback");
    })
  ).rejects.toThrow("rollback");
  await tick();
  expect(transport).not.toHaveBeenCalled();
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  let finished = false;
  await withDatabaseTransaction(async () => {
    expect(scopedTransaction()).toBeTruthy();
    await scheduleDeliveryAfterCommit(async () => {
      expect(scopedTransaction()).toBeUndefined();
      await gate;
      finished = true;
    });
  });
  await tick();
  expect(finished).toBe(false);
  release();
  await tick();
  expect(finished).toBe(true);
});
it("queued jobs retain their own server-selected tenant and cannot reuse closed transaction context", async () => {
  const tenant = (id: string) =>
    ({
      id,
      hosts: [],
      databaseUrl: "unused",
      storageRoot: "unused",
      env: {},
    }) as Tenant;
  const seen: string[] = [];
  await Promise.all(
    ["alpha", "beta"].map(id =>
      runWithTenant(tenant(id), () =>
        withDatabaseTransaction(async () => {
          await scheduleDeliveryAfterCommit(async () => {
            await tick();
            expect(scopedTransaction()).toBeUndefined();
            seen.push(currentTenant()!.id);
          });
        })
      )
    )
  );
  await tick();
  await tick();
  expect(seen.sort()).toEqual(["alpha", "beta"]);
});
