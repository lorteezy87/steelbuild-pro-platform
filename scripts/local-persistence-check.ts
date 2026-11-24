import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../server/db";
import { projects, users } from "../drizzle/schema";

if (new URL(process.env.DATABASE_URL!).pathname !== "/steelbuild_local_test")
  throw new Error("QA database required");
const d = await db();
const [job] = await d
  .select()
  .from(projects)
  .where(eq(projects.code, "LOCAL-UI-QA"));
assert.equal(job?.name, "Local rebuild browser test");
const marker = `local-check:${randomUUID()}`;
try {
  await d.insert(users).values({ openId: marker, name: "Timestamp test" });
  const [user] = await d.select().from(users).where(eq(users.openId, marker));
  assert.ok(
    Math.abs(Date.now() - user.createdAt.getTime()) < 10000,
    "Timestamps must roundtrip correctly"
  );
  console.log(
    "PASS: browser-created job persists after server shutdown; new timestamps roundtrip within ten seconds."
  );
} finally {
  await d.delete(users).where(eq(users.openId, marker));
  await d.$client.end();
}
