import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { users, projects } from "../drizzle/schema";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

if (new URL(process.env.DATABASE_URL!).pathname !== "/steelbuild_local_test")
  throw new Error("QA database required");
globalThis.fetch = async () => {
  throw new Error("External API calls forbidden");
};
const d = await db();
try {
  const [user] = await d
    .select()
    .from(users)
    .where(eq(users.email, "qa@example.test"));
  const [job] = await d
    .select()
    .from(projects)
    .where(eq(projects.code, "LOCAL-UI-QA"));
  const context = {
    user,
    quiet: true,
    req: { headers: {} },
    res: { cookie() {}, clearCookie() {} },
  } as unknown as TrpcContext;
  const c = appRouter.createCaller(context);
  const status = await c.drawings.titleBlock({ projectId: job.id });
  assert.equal(status.reader, "ocr");
  assert.equal(status.ai, true);
  const crops = await Promise.all(
    ["sheet", "title", "rev"].map(async name =>
      (await readFile(`../../work/offline-ocr/${name}.png`)).toString("base64")
    )
  );
  const input = { projectId: job.id, crops, texts: ["", "", ""] };
  assert.equal((await c.drawings.readTitleBlockAI(input)).sheet, "S-201");
  const blocked = appRouter.createCaller({
    ...context,
    user: { ...user, isActive: false },
  });
  await assert.rejects(
    () => blocked.drawings.readTitleBlockAI(input),
    /not enabled/
  );
  const unauthenticated = appRouter.createCaller({ ...context, user: null });
  await assert.rejects(
    () => unauthenticated.drawings.readTitleBlockAI(input),
    /login/i
  );
  console.log(
    "PASS: actual drawing RPC selects offline OCR, reads raster crops, rejects disabled/unauthenticated users, and makes no fetch calls."
  );
} finally {
  await d.$client.end();
}
