import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { users, projects } from "../drizzle/schema";
import { db } from "../server/db";
import { appRouter } from "../server/routers";
import { newFlight } from "../shared/stairs";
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
  const f = {
    ...newFlight(),
    name: "Stair dimensional QA (synthetic placement)",
    run: 143 / 12,
    width: 4.5,
    bottom: 0,
    top: 7 + 11.625 / 12,
    risers: 14,
    landingDepth: 4.5,
  };
  const data = { ...before.settings.data, stairs: [f] };
  const saved = await c.model.saveSettings({
    projectId,
    data,
    expectedVersion: before.settings.version,
  });
  const read = await c.model.job({ projectId });
  assert.deepEqual(read.settings.data.stairs, [f]);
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
      data: { ...data, stairs: [{ ...f, run: -10 }] },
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
  // Keep only the harmless QA fixture for browser verification; the user's database is never selected here.
  console.log(
    "PASS: persisted stair settings, exact readback, stale-write rejection, invalid input rejection, anonymous rejection. QA fixture ready on job " +
      projectId
  );
} finally {
  await d.$client.end();
}
