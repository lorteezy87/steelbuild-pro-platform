import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { requestMemory, trend, stopChild } from "./memory-probe.mjs";
const preload = new URL("./memory-probe-preload.mjs", import.meta.url).href;
test(
  "stopChild terminates live child and returns after prior signal death",
  { timeout: 2000 },
  async () => {
    const child = spawn(
      process.execPath,
      ["--eval", "setInterval(()=>{},1000)"],
      { windowsHide: true, stdio: "ignore" }
    );
    await once(child, "spawn");
    await stopChild(child);
    assert.notEqual(child.signalCode, null);
    assert.equal(child.exitCode, null);
    await stopChild(child);
  }
);
test("trend uses actual time, excludes missing values, and handles insufficient time span", () => {
  assert.equal(
    trend(
      [
        { elapsedSeconds: 0, rss: 10 },
        { elapsedSeconds: 30, rss: 20 },
        { elapsedSeconds: 60, rss: 30 },
        { elapsedSeconds: 90 },
      ],
      "rss"
    ).slopeBytesPerMinute,
    20
  );
  assert.equal(trend([], "rss").samples, 0);
  assert.equal(
    trend([{ elapsedSeconds: 1, rss: 5 }], "rss").slopeBytesPerMinute,
    null
  );
  assert.equal(
    trend(
      [
        { elapsedSeconds: 0, rss: 30 },
        { elapsedSeconds: 60, rss: 10 },
      ],
      "rss"
    ).slopeBytesPerMinute,
    -20
  );
});
test("preload refuses startup without private IPC even with opt-in", async () => {
  const child = spawn(process.execPath, ["--import", preload, "--eval", ""], {
    windowsHide: true,
    env: { ...process.env, KEYSTONE_SYNTHETIC_MEMORY_PROBE: "1" },
    stdio: "ignore",
  });
  assert.notEqual((await once(child, "exit"))[0], 0);
});
test("preload refuses private IPC without opt-in", async () => {
  const child = spawn(process.execPath, ["--import", preload, "--eval", ""], {
    windowsHide: true,
    env: { ...process.env, KEYSTONE_SYNTHETIC_MEMORY_PROBE: "" },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  assert.notEqual((await once(child, "exit"))[0], 0);
});
test("private probe returns child memory and bounds diagnostic GC requests", async () => {
  const child = spawn(
    process.execPath,
    ["--expose-gc", "--import", preload, "--eval", "setInterval(()=>{},1000)"],
    {
      windowsHide: true,
      env: { ...process.env, KEYSTONE_SYNTHETIC_MEMORY_PROBE: "1" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    }
  );
  try {
    const sample = await requestMemory(child);
    assert.equal(sample.pid, child.pid);
    assert.equal(sample.forcedGc, false);
    for (const field of [
      "rss",
      "heapUsed",
      "heapTotal",
      "external",
      "arrayBuffers",
    ])
      assert.ok(Number.isFinite(sample.memory[field]));
    for (let i = 0; i < 4; i++) {
      const diagnostic = await requestMemory(child, { forceGc: true });
      assert.equal(diagnostic.forcedGc, true);
      assert.ok(diagnostic.beforeGc.heapUsed > 0);
    }
    await assert.rejects(requestMemory(child, { forceGc: true }), /limit/);
    assert.equal((await requestMemory(child)).forcedGc, false);
  } finally {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
});
test("request rejects a non-IPC target without creating a transport", async () => {
  await assert.rejects(
    requestMemory({ connected: false }),
    /private child IPC/
  );
});
