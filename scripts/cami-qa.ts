import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { users, projects } from "../drizzle/schema";
import { db } from "../server/db";
import { appRouter } from "../server/routers";
assert.equal(
  new URL(process.env.DATABASE_URL!).pathname,
  "/steelbuild_local_test"
);
const d = await db();
try {
  const [user] = await d
    .select()
    .from(users)
    .where(eq(users.email, "qa@example.test"));
  const [project] = await d
    .select()
    .from(projects)
    .where(eq(projects.code, "LOCAL-UI-QA"));
  const ctx = {
    user,
    quiet: true,
    req: { headers: {} },
    res: { cookie() {}, clearCookie() {} },
  } as any;
  const c = appRouter.createCaller(ctx),
    projectId = project.id;
  const before = await c.model.job({ projectId });
  const cami = JSON.parse(
    readFileSync("../../work/cami/all/generated-draft.json", "utf8")
  );
  const data = { ...before.settings.data, cami };
  const saved = await c.model.saveSettings({
    projectId,
    data,
    expectedVersion: before.settings.version,
  });
  const read = await c.model.job({ projectId });
  assert.deepEqual(read.settings.data.cami, cami);
  assert.deepEqual(read.settings.data.stairs, before.settings.data.stairs);
  await assert.rejects(
    () =>
      c.model.saveSettings({
        projectId,
        data,
        expectedVersion: before.settings.version,
      }),
    /changed/
  );
  await assert.rejects(() =>
    c.model.saveSettings({
      projectId,
      data: {
        ...data,
        cami: { ...cami, assemblies: [...cami.assemblies, cami.assemblies[0]] },
      },
      expectedVersion: saved.version,
    })
  );
  const anonymous = appRouter.createCaller({ ...ctx, user: null });
  await assert.rejects(() =>
    anonymous.model.saveSettings({
      projectId,
      data,
      expectedVersion: saved.version,
    })
  );
  await c.model.saveSettings({
    projectId,
    data: before.settings.data,
    expectedVersion: saved.version,
  });
  console.log(
    "PASS: CAMI save/read, manual stairs preserved, stale/invalid/anonymous writes rejected; QA settings restored."
  );
} finally {
  await d.$client.end();
}
