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
  const stairSet = JSON.parse(
    // A generated draft saved from the builder: pass its path as the first argument.
    readFileSync(process.argv[2] ?? "generated-draft.json", "utf8")
  );
  const data = { ...before.settings.data, stairSet };
  const saved = await c.model.saveSettings({
    projectId,
    data,
    expectedVersion: before.settings.version,
  });
  const read = await c.model.job({ projectId });
  assert.deepEqual(read.settings.data.stairSet, stairSet);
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
        stairSet: {
          ...stairSet,
          assemblies: [...stairSet.assemblies, stairSet.assemblies[0]],
        },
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
    "PASS: stair set save/read, manual stairs preserved, stale/invalid/anonymous writes rejected; QA settings restored."
  );
} finally {
  await d.$client.end();
}
