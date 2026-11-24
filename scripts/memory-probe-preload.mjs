// Loaded explicitly with --import by customer-load.mjs. No HTTP listener or inspector.
import { channel } from "./memory-probe.mjs";
if (
  process.env.KEYSTONE_SYNTHETIC_MEMORY_PROBE !== "1" ||
  !process.connected ||
  typeof process.send !== "function"
) {
  throw Error(
    "Synthetic memory preload requires explicit opt-in and private parent IPC"
  );
}
let forcedGcSamples = 0;
process.on("message", message => {
  if (
    message?.channel !== channel ||
    message.type !== "sample" ||
    !Number.isSafeInteger(message.id) ||
    typeof message.forceGc !== "boolean"
  )
    return;
  const reply = { channel, type: "snapshot", id: message.id };
  try {
    const before = process.memoryUsage();
    if (message.forceGc) {
      if (typeof global.gc !== "function")
        throw Error("Diagnostic GC unavailable");
      if (++forcedGcSamples > 4)
        throw Error("Diagnostic GC sample limit reached");
      global.gc();
      global.gc();
    }
    Object.assign(reply, {
      pid: process.pid,
      timestampUtc: new Date().toISOString(),
      forcedGc: message.forceGc,
      memory: process.memoryUsage(),
      ...(message.forceGc ? { beforeGc: before } : {}),
    });
  } catch (error) {
    reply.error = error.message;
  }
  if (process.connected) process.send(reply, () => {});
});
