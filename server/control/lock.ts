import mysql from "mysql2/promise";

/**
 * One-at-a-time work across every app process, using a named lock in the control database.
 *
 * The lock belongs to its own connection: if the process holding it dies, the database releases it,
 * so a crash can never leave it stuck. It coordinates; it is not a guarantee against two holders in
 * the rare case the connection drops mid-work, so the work itself must be safe to repeat.
 *
 * Returns `{ held: false }` when another process has the lock and the wait ran out.
 */
export async function withControlLock<T>(
  name: string,
  work: () => Promise<T>,
  options: { waitSeconds?: number; url?: string } = {}
): Promise<{ held: true; value: T } | { held: false }> {
  const waitSeconds = options.waitSeconds ?? 0;
  if (!/^[a-z][a-z0-9-]{0,40}$/.test(name))
    throw new Error("Lock names are lowercase letters, digits and dashes");
  if (!Number.isInteger(waitSeconds) || waitSeconds < 0 || waitSeconds > 3600)
    throw new Error("Lock wait must be 0 to 3600 seconds");
  const url = options.url ?? process.env.CONTROL_DATABASE_URL?.trim();
  if (!url) throw new Error("The control database is not configured");
  const lockName = `steelbuild:${name}`;
  const connection = await mysql.createConnection({
    uri: url,
    connectTimeout: 10_000,
  });
  // A dropped connection must not crash the process; the lock is simply gone.
  connection.on("error", () => undefined);
  try {
    const [rows] = await connection.query<mysql.RowDataPacket[]>(
      {
        sql: "SELECT GET_LOCK(?, ?) AS acquired",
        timeout: waitSeconds * 1000 + 10_000,
      },
      [lockName, waitSeconds]
    );
    if (Number(rows[0]?.acquired) !== 1) return { held: false };
    try {
      return { held: true, value: await work() };
    } finally {
      await connection
        .query({ sql: "SELECT RELEASE_LOCK(?)", timeout: 5_000 }, [lockName])
        .catch(() => undefined);
    }
  } finally {
    connection.destroy();
  }
}
