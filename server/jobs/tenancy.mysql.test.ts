import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { db, closeTenantDatabases } from "../db";
import { currentTenant, runWithTenant, type Tenant } from "../tenancy";
import { withDatabaseLock } from "../services/databaseLock";

// Explicit disposable local fixture only. Does not contact configured production databases.
const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";
(enabled ? describe : describe.skip)(
  "real tenant job database and advisory lock boundaries",
  () => {
    let admin: mysql.Connection, folder: string;
    const names: string[] = [],
      tenants: Tenant[] = [];
    const connections: mysql.Connection[] = [];
    beforeAll(async () => {
      admin = await mysql.createConnection(process.env.POSTING_TEST_MYSQL!);
      folder = await mkdtemp(path.join(tmpdir(), "keystonejobs-"));
      const stamp = Date.now().toString(36) + process.pid.toString(36);
      for (const label of ["alpha", "beta"]) {
        const name = `ksjob${stamp}${label}`,
          password = randomBytes(24).toString("hex");
        names.push(name);
        await admin.query(`CREATE DATABASE \`${name}\``);
        await admin.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [
          password,
        ]);
        await admin.query(
          `GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`
        );
        const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`;
        const connection = await mysql.createConnection(databaseUrl);
        connections.push(connection);
        await connection.query(
          "CREATE TABLE job_probe (id INT PRIMARY KEY, marker VARCHAR(100) NOT NULL)"
        );
        await connection.query("INSERT INTO job_probe VALUES (1, ?)", [
          label + " pending",
        ]);
        tenants.push({
          id: `job-${label}`,
          hosts: [`${label}.example.test`],
          databaseUrl,
          storageRoot: path.join(folder, label),
          env: {},
        });
      }
      vi.stubEnv("SHARED_HOSTING", "true");
      // Poison legacy fallback: any accidentally unscoped connection must fail.
      vi.stubEnv("DATABASE_URL", "mysql://invalid:invalid@127.0.0.1:1/invalid");
    });
    afterAll(async () => {
      await closeTenantDatabases();
      for (const connection of connections) await connection.end();
      if (admin) {
        for (const name of names) {
          await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
          await admin.query(`DROP USER IF EXISTS '${name}'@'%'`);
        }
        await admin.end();
      }
      vi.unstubAllEnvs();
      if (folder) await rm(folder, { recursive: true, force: true });
    });
    it("preserves company scope through delayed job work and actual writes to overlapping IDs", async () => {
      await Promise.all(
        tenants.map(tenant =>
          runWithTenant(tenant, async () => {
            await withDatabaseLock("fixture-sweep", async () => {
              await new Promise(resolve => setTimeout(resolve, 5));
              expect(currentTenant()?.id).toBe(tenant.id);
              const connection = await db();
              await connection.execute(
                sql`UPDATE job_probe SET marker = ${tenant.id + " completed"} WHERE id = 1`
              );
            });
          })
        )
      );
      for (let i = 0; i < tenants.length; i++) {
        const [rows] = await connections[i].query<mysql.RowDataPacket[]>(
          "SELECT marker FROM job_probe WHERE id=1"
        );
        expect(rows[0].marker).toBe(tenants[i].id + " completed");
      }
      await expect(db()).rejects.toThrow("Company context");
      await expect(
        withDatabaseLock("fixture-sweep", async () => {})
      ).rejects.toThrow("Company context");
    });
    it("excludes a competing worker in one company while allowing the other company's same lock scope", async () => {
      let release!: () => void, entered!: () => void;
      const held = new Promise<void>(resolve => {
        release = resolve;
      });
      const ready = new Promise<void>(resolve => {
        entered = resolve;
      });
      const owner = runWithTenant(tenants[0], () =>
        withDatabaseLock("fixture-contention", async () => {
          entered();
          await held;
          return "owner";
        })
      );
      await ready;
      try {
        const duplicate = vi.fn(async () => "wrong");
        expect(
          await runWithTenant(tenants[0], () =>
            withDatabaseLock("fixture-contention", duplicate)
          )
        ).toBeUndefined();
        expect(duplicate).not.toHaveBeenCalled();
        expect(
          await runWithTenant(tenants[1], () =>
            withDatabaseLock("fixture-contention", async () => "other company")
          )
        ).toBe("other company");
      } finally {
        release();
        await owner;
      }
      expect(
        await runWithTenant(tenants[0], () =>
          withDatabaseLock("fixture-contention", async () => "released")
        )
      ).toBe("released");
    });
    it("observes real coordination connection termination and permits replacement ownership", async () => {
      let entered!: () => void;
      const ready = new Promise<void>(resolve => (entered = resolve));
      const owner = runWithTenant(tenants[0], () =>
        withDatabaseLock("fixture-kill", async signal => {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(Error("Lock-loss signal not observed")),
              5000
            );
            signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true }
            );
            entered();
          });
          signal.throwIfAborted();
        })
      );
      const outcome = owner.then(
        () => null,
        error => error
      );
      await ready;
      const name =
        "ks:" +
        createHash("sha256")
          .update(`${names[0]}:fixture-kill`)
          .digest("hex")
          .slice(0, 60);
      const [rows] = await admin.query<mysql.RowDataPacket[]>(
        "SELECT IS_USED_LOCK(?) AS id",
        [name]
      );
      expect(Number.isSafeInteger(Number(rows[0].id))).toBe(true);
      await admin.query("KILL CONNECTION " + Number(rows[0].id));
      expect((await outcome)?.name).toBe("DatabaseLockLostError");
      expect(
        await runWithTenant(tenants[0], () =>
          withDatabaseLock("fixture-kill", async () => "replacement")
        )
      ).toBe("replacement");
    });
  }
);
