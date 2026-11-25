import { randomBytes } from "node:crypto";
import path from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

/**
 * The database side of creating a company: its own schema, its own account limited to that schema,
 * and the application tables. Used by the hosted bootstrap (first company on a server) and by
 * self-serve signup. Nothing here logs a URL, a password or a grant.
 */
export const newSecret = (bytes: number) =>
  randomBytes(bytes).toString("base64url");

/** Schema and account name: letters and digits only (no grant wildcards), within MySQL's 32-character limit. */
export function databaseNameFor(companyId: string) {
  return `sbp${companyId.replace(/[^a-z0-9]/g, "")}`.slice(0, 32);
}

function adminUrl(value: string, setting: string) {
  let admin: URL;
  try {
    admin = new URL(value);
  } catch {
    throw new Error(`${setting} is not a valid URL`);
  }
  if (admin.protocol !== "mysql:" || !admin.hostname)
    throw new Error(`${setting} must be a mysql:// URL`);
  return admin;
}

async function connectWhenReady(
  url: string,
  setting: string,
  attempts: number
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await mysql.createConnection(url);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      // Wrong credentials or a bad URL will not fix themselves; only wait for a server still starting.
      const waiting = [
        "ECONNREFUSED",
        "ENOTFOUND",
        "ETIMEDOUT",
        "EAI_AGAIN",
        "ECONNRESET",
        "PROTOCOL_CONNECTION_LOST",
      ].includes(code);
      if (!waiting || attempt >= attempts)
        throw new Error(
          `Cannot reach the database with ${setting} (${code || "connection failed"})`
        );
      console.log(
        `[provisioning] database not ready; retrying in 5s (${attempt}/${attempts})`
      );
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

export type CreateDatabaseOptions = {
  /** Name of the setting that supplied the admin URL, for error messages. */
  setting?: string;
  /**
   * true: fail if the schema or the account already exists (self-serve signup must never adopt
   * something it did not create). false: reuse them and reset the account password (hosted
   * bootstrap recovering after a lost registry).
   */
  exclusive: boolean;
  /** Connection attempts while the server is still starting. */
  attempts?: number;
};

/**
 * Creates the company's schema and its own account, limited to that schema, and returns the
 * company's database URL (which contains the new password).
 */
export async function createCompanyDatabase(
  adminDatabaseUrl: string,
  name: string,
  options: CreateDatabaseOptions
) {
  const setting = options.setting ?? "the provisioning database URL";
  const admin = adminUrl(adminDatabaseUrl, setting);
  if (!/^[a-z0-9]+$/.test(name)) throw new Error("Invalid company schema name");
  const password = newSecret(24);
  const connection = await connectWhenReady(
    adminDatabaseUrl,
    setting,
    options.attempts ?? 24
  );
  try {
    // `name` is validated to letters and digits above, so it is safe as an identifier.
    if (options.exclusive) {
      const [schemas] = await connection.query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
        [name]
      );
      const [accounts] = await connection.query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM mysql.user WHERE User = ?",
        [name]
      );
      if (schemas.length || accounts.length)
        throw new Error("A database or account with this name already exists");
      await connection.query(
        `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
      );
      try {
        await connection.query("CREATE USER ?@'%' IDENTIFIED BY ?", [
          name,
          password,
        ]);
        await connection.query(
          `GRANT ALL PRIVILEGES ON \`${name}\`.* TO ?@'%'`,
          [name]
        );
      } catch (error) {
        // Leave nothing behind: this call created the schema, so it may remove it.
        await connection
          .query(`DROP DATABASE IF EXISTS \`${name}\``)
          .catch(() => undefined);
        await connection
          .query("DROP USER IF EXISTS ?@'%'", [name])
          .catch(() => undefined);
        throw error;
      }
    } else {
      await connection.query(
        `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
      );
      await connection.query(
        "CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ?",
        [name, password]
      );
      await connection.query("ALTER USER ?@'%' IDENTIFIED BY ?", [
        name,
        password,
      ]);
      await connection.query(`GRANT ALL PRIVILEGES ON \`${name}\`.* TO ?@'%'`, [
        name,
      ]);
    }
  } finally {
    await connection.end();
  }
  const url = new URL(`mysql://${admin.host}/${name}`);
  url.username = name;
  url.password = password;
  return url.toString();
}

/**
 * Removes a schema and account created by a signup that did not finish. The caller is responsible
 * for proving the name belongs to no registered company.
 */
export async function dropCompanyDatabase(
  adminDatabaseUrl: string,
  name: string
) {
  adminUrl(adminDatabaseUrl, "the provisioning database URL");
  if (!/^sbp[a-z0-9]+$/.test(name))
    throw new Error("Invalid company schema name");
  const connection = await mysql.createConnection(adminDatabaseUrl);
  try {
    await connection.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await connection.query("DROP USER IF EXISTS ?@'%'", [name]);
  } finally {
    await connection.end();
  }
}

/** Applies the checked-in migrations to one company's schema, in process. */
export async function migrateCompanyDatabase(databaseUrl: string) {
  const connection = await mysql.createConnection({
    uri: databaseUrl,
    multipleStatements: true,
  });
  try {
    await migrate(drizzle(connection), {
      migrationsFolder: path.resolve(process.env.MIGRATIONS_DIR || "drizzle"),
    });
  } finally {
    await connection.end();
  }
}
