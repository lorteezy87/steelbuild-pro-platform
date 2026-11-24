// Synthetic-test IPC only: deliberately not imported by application code.
export const channel = "keystone-synthetic-memory-v1";
export const fields = [
  "rss",
  "heapUsed",
  "heapTotal",
  "external",
  "arrayBuffers",
];
let sequence = 0;
export async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise(resolve => child.once("exit", resolve));
  child.kill();
  await done;
}
export function requestMemory(
  child,
  { forceGc = false, timeoutMs = 5000 } = {}
) {
  return new Promise((resolve, reject) => {
    if (!child?.connected)
      return reject(Error("Memory probe requires private child IPC"));
    const id = ++sequence;
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", receive);
      child.off("exit", exited);
    };
    const fail = error => {
      cleanup();
      reject(error);
    };
    const receive = message => {
      if (
        message?.channel !== channel ||
        message.id !== id ||
        message.type !== "snapshot"
      )
        return;
      cleanup();
      if (message.error) reject(Error(message.error));
      else resolve(message);
    };
    const exited = () => fail(Error("Memory probe child exited"));
    const timer = setTimeout(
      () => fail(Error("Memory probe IPC timeout")),
      timeoutMs
    );
    child.on("message", receive);
    child.once("exit", exited);
    child.send({ channel, id, type: "sample", forceGc }, error => {
      if (error) fail(error);
    });
  });
}
export function trend(rows, field) {
  const points = rows.filter(
    row => Number.isFinite(row[field]) && Number.isFinite(row.elapsedSeconds)
  );
  if (!points.length)
    return {
      samples: 0,
      firstBytes: null,
      lastBytes: null,
      slopeBytesPerMinute: null,
    };
  const meanTime =
    points.reduce((sum, row) => sum + row.elapsedSeconds, 0) / points.length;
  const meanBytes =
    points.reduce((sum, row) => sum + row[field], 0) / points.length;
  const denominator = points.reduce(
    (sum, row) => sum + (row.elapsedSeconds - meanTime) ** 2,
    0
  );
  return {
    samples: points.length,
    firstBytes: points[0][field],
    lastBytes: points.at(-1)[field],
    minBytes: Math.min(...points.map(row => row[field])),
    maxBytes: Math.max(...points.map(row => row[field])),
    slopeBytesPerMinute: denominator
      ? (60 *
          points.reduce(
            (sum, row) =>
              sum + (row.elapsedSeconds - meanTime) * (row[field] - meanBytes),
            0
          )) /
        denominator
      : null,
  };
}
