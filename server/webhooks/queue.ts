import {
  afterDatabaseCommit,
  outsideDatabaseTransaction,
} from "../transactionContext";
import {
  currentTenant,
  requireTenant,
  runWithTenant,
  sharedHosting,
} from "../tenancy";

/** Best-effort acceleration only. Rejected queue entries remain in the durable outbox. */
export function createDeliveryQueue(concurrency = 4, maxWaiting = 100) {
  let active = 0;
  const waiting: Array<() => Promise<unknown>> = [];
  function pump() {
    while (active < concurrency && waiting.length) {
      const work = waiting.shift()!;
      active++;
      void Promise.resolve()
        .then(work)
        .catch(() => undefined)
        .finally(() => {
          active--;
          pump();
        });
    }
  }
  return {
    offer(work: () => Promise<unknown>) {
      if (active >= concurrency && waiting.length >= maxWaiting) return false;
      waiting.push(work);
      pump();
      return true;
    },
    state: () => ({ active, waiting: waiting.length }),
  };
}
const deliveries = createDeliveryQueue();

/** Capture only the existing server-selected company, never a client-supplied tenant. */
export async function scheduleDeliveryAfterCommit(
  work: () => Promise<unknown>
) {
  const tenant = sharedHosting() ? requireTenant() : currentTenant();
  await afterDatabaseCommit(async () => {
    outsideDatabaseTransaction(() =>
      deliveries.offer(() =>
        outsideDatabaseTransaction(() =>
          tenant ? runWithTenant(tenant, work) : work()
        )
      )
    );
  });
}
