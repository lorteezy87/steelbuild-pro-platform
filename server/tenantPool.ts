import { createPool } from "mysql2";
import { tenantPoolConnections } from "./control/capacity";

/** Per-company bounds. Saturation rejects excess work instead of retaining an unbounded queue. */
export function createTenantPool(uri: string) {
  const pool = createPool({
    uri,
    connectionLimit: tenantPoolConnections(),
    maxIdle: 2,
    idleTimeout: 60_000,
    waitForConnections: true,
    queueLimit: 100,
    connectTimeout: 10_000,
    timezone: "Z",
    multipleStatements: false,
  });
  pool.on("connection", connection =>
    connection.query("SET time_zone = '+00:00'")
  );
  return pool;
}
