import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { users, notifications } from "../drizzle/schema";
import { db } from "../server/db";
import { appRouter } from "../server/routers";
import { notifyOwner } from "../server/_core/notification";

assert.equal(
  new URL(process.env.DATABASE_URL!).pathname,
  "/steelbuild_local_test"
);
assert.equal(process.env.LOCAL_MODE, "true");
const d = await db();
const [root] = await d
  .select()
  .from(users)
  .where(eq(users.email, "qa@example.test"));
assert.ok(root);
const c = appRouter.createCaller({
  user: root,
  quiet: true,
  req: { headers: {} },
  res: { cookie() {}, clearCookie() {} },
} as any);
const marker = `audit-${randomUUID()}`;
const email = `${marker}@example.test`;
const password = randomUUID();
let id: number | undefined;
const login = (email: string, password: string) =>
  fetch("http://127.0.0.1:3108/api/local/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
try {
  ({ id } = await c.admin.users.create({
    name: "Disposable local audit",
    email,
    localPassword: password,
    accessType: "full",
  }));
  const result = await login(email, password);
  assert.equal(result.status, 200);
  const cookie = result.headers.get("set-cookie")!.split(";")[0];
  await c.admin.users.update({ id, email: `new-${email}` });
  assert.equal((await login(`new-${email}`, password)).status, 200);
  const replacement = randomUUID();
  await c.admin.users.update({ id, localPassword: replacement });
  assert.equal((await login(`new-${email}`, password)).status, 401);
  assert.equal((await login(`new-${email}`, replacement)).status, 200);
  const oldSession = await fetch("http://127.0.0.1:3108/api/trpc/auth.me", {
    headers: { cookie },
  }).then(r => r.json());
  assert.equal(oldSession.result?.data?.json ?? null, null);
  await assert.rejects(() =>
    c.admin.users.update({ id: id!, email: root.email! })
  );
  await c.admin.users.update({ id, isActive: false });
  assert.equal((await login(`new-${email}`, replacement)).status, 401);
  assert.equal(
    await notifyOwner({ title: marker, content: "Local notification audit" }),
    true
  );
  const found = await d
    .select()
    .from(notifications)
    .where(eq(notifications.title, marker));
  assert.ok(found.some(n => n.userId === root.id));
  const config = await fetch(
    "http://127.0.0.1:3108/api/platform/config.js"
  ).then(r => r.text());
  assert.ok(config.includes('"localMode":true'));
  assert.ok(!config.includes("manus.im"));
  console.log(
    "PASS: staff login, email change, password reset, revoked old session, duplicate rejection, disabled login, local owner notifications, isolated runtime config."
  );
} finally {
  await d.delete(notifications).where(eq(notifications.title, marker));
  if (id) {
    await d.execute(sql`DELETE FROM local_credentials WHERE userId=${id}`);
    await d.delete(users).where(eq(users.id, id));
  }
  await d.$client.end();
}
