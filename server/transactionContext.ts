import { AsyncLocalStorage } from "node:async_hooks";
import { db, type Db } from "./db";
import { tenantStateKey } from "./tenantState";

type Scope = {
  database: Db;
  tenant: string;
  active: boolean;
  afterCommit: Array<() => Promise<unknown>>;
};
const transactions = new AsyncLocalStorage<Scope>();
export function scopedTransaction(): Db | undefined {
  const state = transactions.getStore();
  if (!state) return;
  if (!state.active) throw new Error("Transaction context is closed");
  if (state.tenant !== tenantStateKey())
    throw new Error("Transaction cannot cross company boundaries");
  return state.database;
}
/** Helpers using db() share the same transaction and connection; nested calls join the outer transaction. */
export async function withDatabaseTransaction<T>(
  work: () => Promise<T>
): Promise<T> {
  if (scopedTransaction()) return work();
  const database = await db();
  const state: Scope = {
    database,
    tenant: tenantStateKey(),
    active: true,
    afterCommit: [],
  };
  let result: T;
  try {
    result = await database.transaction(tx =>
      transactions.run(
        { ...state, database: tx as unknown as Db },
        async () => {
          // Share closure state so detached work can never reuse a completed transaction.
          const current = transactions.getStore()!;
          try {
            return await work();
          } finally {
            current.active = false;
          }
        }
      )
    );
  } catch (error) {
    state.afterCommit.length = 0;
    throw error;
  } finally {
    state.active = false;
  }
  for (const callback of state.afterCommit) {
    try {
      await callback();
    } catch {
      console.warn(
        "[jobs] committed outbox dispatch deferred to durable retry"
      );
    }
  }
  return result;
}
/** Persist durable outbox rows in the transaction; dispatch only after successful commit. */
export async function afterDatabaseCommit(work: () => Promise<unknown>) {
  const state = transactions.getStore();
  if (state) {
    scopedTransaction();
    state.afterCommit.push(work);
    return;
  }
  await work();
}

/** Detach background work from any completed transaction while retaining other server context. */
export function outsideDatabaseTransaction<T>(work: () => T): T {
  return transactions.exit(work);
}
