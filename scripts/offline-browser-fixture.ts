/** Synthetic browser fixture only. Never reads or changes an existing company database. */
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdir, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { productionCatalog } from "../server/services/productionCatalog";

if (process.env.POSTING_TEST_MYSQL !== "mysql://root@127.0.0.1:33079")
  throw new Error("Explicit disposable loopback test server required.");
const root = path.resolve(process.argv[2] || "../round2-browser");
await mkdir(root, { recursive: true });
const name = "keystone_browser_test_" + Date.now();
const admin = await mysql.createConnection(process.env.POSTING_TEST_MYSQL);
await admin.query(`CREATE DATABASE \`${name}\``);
await admin.end();
const uri = process.env.POSTING_TEST_MYSQL + "/" + name;
const connection = await mysql.createConnection(uri);
try {
  const d = drizzle(connection);
  await migrate(d, { migrationsFolder: "./drizzle" });
  await connection.query(
    "INSERT INTO projects(id,code,name,state,totalTons,totalPieces,managerId,progressMethod) VALUES(1,'FIELD-TEST','Synthetic field job','active',10,20,1,'tonnage'),(2,'OTHER-TEST','Other synthetic job','active',10,20,1,'tonnage')"
  );
  await connection.query(
    "INSERT INTO tasks(id,projectId,name,kind,plannedTons,plannedPieces) VALUES(1,1,'Sequence A','sequence',10,20),(2,2,'Other sequence','sequence',10,20)"
  );
  await connection.query(
    "INSERT INTO equipment(id,name,type) VALUES(1,'Synthetic crane','crane')"
  );
  await connection.query(
    "INSERT INTO model_imports(id,projectId,name,format,fileName,fileKey,sizeBytes,sha256,status) VALUES(1,1,'Synthetic indexed IFC','ifc','fixture.ifc','projects/1/fixture.ifc',10,REPEAT('a',64),'ready')"
  );
  await connection.query(
    "INSERT INTO model_import_elements(importId,projectId,guid,ifcType,name,weightLb) VALUES(1,1,'0000000000000000000001','IFCELEMENTASSEMBLY','Test piece 8lb',8),(1,1,'0000000000000000000002','IFCBEAM','Test unknown weight',NULL)"
  );
  const catalog = await d.transaction(tx =>
    productionCatalog(tx as never, 1, [
      "ifc:0000000000000000000001",
      "ifc:0000000000000000000002",
    ])
  );
  await writeFile(
    path.join(root, "fixture.json"),
    JSON.stringify(
      {
        databaseUrl: uri,
        database: name,
        root,
        port: 3111,
        origin: "http://localhost:3111",
        email: "synthetic-field@example.invalid",
        password: randomBytes(24).toString("hex"),
        passphrase: randomBytes(20).toString("hex"),
        pieces: [...catalog.values()].map(p => ({
          key: p.key,
          fingerprint: p.fingerprint,
        })),
      },
      null,
      2
    ),
    { flag: "wx", mode: 0o600 }
  );
  console.log(
    "Created synthetic browser fixture. Private configuration is outside the source archive."
  );
} finally {
  await connection.end();
}
