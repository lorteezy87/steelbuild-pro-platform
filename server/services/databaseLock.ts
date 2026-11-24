import { requireTenant, sharedHosting } from "../tenancy";
import { createHash } from "node:crypto";
import mysql from "mysql2/promise";

export class DatabaseLockLostError extends Error {
  constructor() {
    super("Database coordination lock lost; stop scheduling new work");
    this.name = "DatabaseLockLostError";
  }
}

/** Advisory coordination only: domain transactions/receipts fence business effects.
 * The signal stops new steps after observed ownership loss, not an already-running SQL operation.
 */
export async function withDatabaseLock<T>(
  scope: string,
  work: (signal: AbortSignal) => Promise<T>,
  waitSeconds = 0
): Promise<T | undefined> {
  if (!Number.isInteger(waitSeconds) || waitSeconds < 0 || waitSeconds > 60)
    throw new Error("Lock wait must be 0 to 60 seconds");
  const url = sharedHosting()
    ? requireTenant().databaseUrl
    : process.env.DATABASE_URL;
  if (!url) throw new Error("Database is not available");
  const connection = await mysql.createConnection({
    uri: url,
    connectTimeout: 10_000,
  });
  const controller = new AbortController();
  let closing = false,
    probing = false,
    heartbeat: ReturnType<typeof setInterval> | undefined;
  const lost = () => {
    if (!closing && !controller.signal.aborted) {
      controller.abort(new DatabaseLockLostError());
      connection.destroy();
    }
  };
  // Retain listeners until the private connection is collected: destruction may emit asynchronously.
  connection.on("error", lost);
  connection.on("end", lost);
  let name: string | undefined;
  try {
    const [rows] = await connection.query<any[]>({
      sql: "SELECT DATABASE() AS dbName",
      timeout: 5_000,
    });
    name =
      "ks:" +
      createHash("sha256")
        .update(`${rows[0].dbName}:${scope}`)
        .digest("hex")
        .slice(0, 60);
    const [lock] = await connection.query<any[]>(
      {
        sql: "SELECT GET_LOCK(?, ?) AS acquired",
        timeout: waitSeconds * 1000 + 5_000,
      },
      [name, waitSeconds]
    );
    if (lock[0]?.acquired !== 1) return undefined;
    controller.signal.throwIfAborted();
    heartbeat = setInterval(() => {
      if (probing || controller.signal.aborted) return;
      probing = true;
      void connection
        .query<any[]>(
          {
            sql: "SELECT IS_USED_LOCK(?) AS owner, CONNECTION_ID() AS connectionId",
            timeout: 5_000,
          },
          [name]
        )
        .then(([rows]) => {
          if (
            !rows[0]?.owner ||
            Number(rows[0].owner) !== Number(rows[0].connectionId)
          )
            lost();
        })
        .catch(lost)
        .finally(() => {
          probing = false;
        });
    }, 5_000);
    heartbeat.unref();
    const result = await work(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    closing = true;
    if (heartbeat) clearInterval(heartbeat);
    try {
      if (name && !controller.signal.aborted)
        await connection.query(
          { sql: "SELECT RELEASE_LOCK(?)", timeout: 2_000 },
          [name]
        );
    } catch {
      /* Cleanup must not replace a callback error or a completed durable result. */
    } finally {
      connection.destroy();
    }
  }
}
