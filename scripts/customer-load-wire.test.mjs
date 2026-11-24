import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { wire } from "./customer-load-wire.mjs";
async function serverTest(handler, run) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
test("wire preserves response status and body", () =>
  serverTest(
    (req, res) => {
      res.statusCode = 201;
      res.end("synthetic");
    },
    async url => {
      const response = await wire(url);
      assert.equal(response.status, 201);
      assert.equal(await response.text(), "synthetic");
    }
  ));
test("wire rejects a truncated response instead of waiting forever", () =>
  serverTest(
    (req, res) => {
      res.writeHead(200, { "content-length": "100" });
      res.write("short");
      setTimeout(() => res.destroy(), 20);
    },
    async url => {
      await assert.rejects(wire(url, {}, 1000), /aborted|reset|socket/i);
    }
  ));
test("absolute deadline bounds a continually streaming response", () =>
  serverTest(
    (req, res) => {
      res.writeHead(200);
      const timer = setInterval(() => res.write("."), 20);
      res.on("close", () => clearInterval(timer));
    },
    async url => {
      const start = performance.now();
      await assert.rejects(wire(url, {}, 150), /wall-clock deadline/);
      assert.ok(performance.now() - start < 1000);
    }
  ));
