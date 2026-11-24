// QA-only preload: fail immediately if audited workflows attempt an external HTTP request.
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
const allowed = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
function guard(input) {
  const hostname =
    typeof input === "string" || input instanceof URL
      ? new URL(input).hostname
      : input.hostname || String(input.host || "localhost").split(":")[0];
  if (!allowed.has(hostname)) {
    console.error(`AUDIT BLOCKED: external HTTP request to ${hostname}`);
    throw new Error(
      `External HTTP is disabled in this local audit: ${hostname}`
    );
  }
}
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  guard(input instanceof Request ? input.url : input);
  return originalFetch(input, init);
};
for (const module of [http, https])
  for (const method of ["request", "get"]) {
    const original = module[method];
    module[method] = function (input, ...rest) {
      guard(input);
      return original.call(this, input, ...rest);
    };
  }
syncBuiltinESMExports();
console.log("LOCAL AUDIT: external HTTP disabled; loopback services only.");
