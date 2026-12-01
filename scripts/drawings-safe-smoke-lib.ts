/**
 * Safe integration check: creates dedicated temporary jobs/users, never demo data,
 * never edits an existing job, and removes only its own fixtures in finally.
 * Explicit invocation: pnpm exec tsx scripts/drawings-safe-smoke.ts --run
 * A tiny verification PDF is uploaded to exercise durable storage. Record cleanup
 * does not physically delete that object (the runtime has no storage delete API).
 */
import assert from "node:assert/strict";
import { type User } from "../drizzle/schema";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

export const caller = (user: User) =>
  appRouter.createCaller({
    user,
    quiet: true,
    req: { headers: {} } as TrpcContext["req"],
    res: { cookie() {}, clearCookie() {} } as unknown as TrpcContext["res"],
  });

export let passed = 0;

export function check(name: string, condition: unknown) {
  assert.ok(condition, name);
  passed++;
  console.log(`PASS ${name}`);
}

export async function rejects(
  name: string,
  fn: () => Promise<unknown>,
  pattern: RegExp
) {
  await assert.rejects(fn, pattern);
  passed++;
  console.log(`PASS ${name}`);
}

export function verificationPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((value, i) => {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${value}\nendobj\n`;
  });
  const start = Buffer.byteLength(body);
  body += "xref\n0 5\n0000000000 65535 f \n";
  body += offsets
    .slice(1)
    .map(n => `${String(n).padStart(10, "0")} 00000 n \n`)
    .join("");
  body += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body);
}
