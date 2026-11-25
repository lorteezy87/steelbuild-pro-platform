import { and, eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { InsertUser, users } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { sharedHosting as sharedAuthMode } from "./tenancy";
import { createPool } from "mysql2";
import { createTenantPool } from "./tenantPool";
import { scopedTransaction } from "./transactionContext";
import { sharedHosting, requireTenant } from "./tenancy";

let _db: ReturnType<typeof drizzle> | null = null;
const tenantDbs = new Map<string, ReturnType<typeof drizzle>>();
const tenantPools = new Map<string, ReturnType<typeof createPool>>();
/** Process shutdown / isolated integration-test cleanup. Never exposed as a customer API. */
export async function closeTenantDatabases() {
  await Promise.all(
    [...tenantPools.values()].map(
      pool =>
        new Promise<void>((resolve, reject) =>
          pool.end(error => (error ? reject(error) : resolve()))
        )
    )
  );
  tenantPools.clear();
  tenantDbs.clear();
}

/** Drop one company's connections, for a company that was removed or re-pointed while running. */
export async function closeTenantDatabase(id: string) {
  const pool = tenantPools.get(id);
  tenantPools.delete(id);
  tenantDbs.delete(id);
  if (pool) await new Promise<void>(resolve => pool.end(() => resolve()));
}

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb(): Promise<ReturnType<typeof drizzle> | null> {
  const transaction = scopedTransaction();
  if (transaction) return transaction;
  if (sharedHosting()) {
    const tenant = requireTenant();
    let scoped = tenantDbs.get(tenant.id);
    if (!scoped) {
      const pool = createTenantPool(tenant.databaseUrl);
      scoped = drizzle(pool);
      tenantPools.set(tenant.id, pool);
      tenantDbs.set(tenant.id, scoped);
    }
    return scoped;
  }
  if (!_db && process.env.DATABASE_URL) {
    try {
      if (process.env.LOCAL_MODE === "true") {
        const pool = createPool(process.env.DATABASE_URL);
        pool.on("connection", connection =>
          connection.query("SET time_zone = '+00:00'")
        );
        _db = drizzle(pool);
      } else _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** Returns the database or throws; use in request handlers. */
export async function db(): Promise<Db> {
  const d = await getDb();
  if (!d) throw new Error("Database is not available");
  return d;
}

/**
 * Upsert a signed-in user.
 * - A pre-created user (openId "local:...") with the same email is linked to this login.
 * - The first user ever (or the configured owner) becomes an Admin with Full access.
 */
export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const d = await db();

  try {
    const existing = await d
      .select()
      .from(users)
      .where(eq(users.openId, user.openId))
      .limit(1);

    if (
      sharedAuthMode() &&
      (!existing.length ||
        !existing[0].isActive ||
        existing[0].accessType === "passive")
    ) {
      throw new Error("Active provisioned tenant membership required");
    }
    if (!sharedAuthMode() && !existing.length && user.email) {
      const placeholder = await d
        .select()
        .from(users)
        .where(and(eq(users.email, user.email), like(users.openId, "local:%")))
        .limit(1);
      if (placeholder.length) {
        await d
          .update(users)
          .set({
            openId: user.openId,
            loginMethod: user.loginMethod ?? null,
            lastSignedIn: user.lastSignedIn ?? new Date(),
            name: placeholder[0].name || user.name || null,
          })
          .where(eq(users.id, placeholder[0].id));
        return;
      }
    }

    if (existing.length) {
      const set: Partial<InsertUser> = {
        lastSignedIn: user.lastSignedIn ?? new Date(),
      };
      if (user.email !== undefined && !existing[0].email)
        set.email = user.email;
      if (user.name && !existing[0].name) set.name = user.name;
      if (user.loginMethod !== undefined) set.loginMethod = user.loginMethod;
      if (
        !sharedAuthMode() &&
        user.openId === ENV.ownerOpenId &&
        existing[0].role !== "admin"
      ) {
        set.role = "admin";
        set.accessType = "full";
      }
      await d.update(users).set(set).where(eq(users.id, existing[0].id));
      return;
    }

    const anyAdmin = await d
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "admin"))
      .limit(1);
    const makeAdmin = !anyAdmin.length || user.openId === ENV.ownerOpenId;
    await d.insert(users).values({
      openId: user.openId,
      name: user.name ?? null,
      email: user.email ?? null,
      loginMethod: user.loginMethod ?? null,
      lastSignedIn: user.lastSignedIn ?? new Date(),
      role: makeAdmin ? "admin" : "user",
      accessType: makeAdmin ? "full" : "team_member",
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const d = await getDb();
  if (!d) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }
  const result = await d
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}
