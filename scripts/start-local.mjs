import "dotenv/config";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startLocalDatabase } from "./local-database.mjs";

if (process.env.LOCAL_MODE !== "true")
  throw new Error("Run local setup first.");
const stopDatabase = await startLocalDatabase();
const child = spawn(process.execPath, ["scripts/run.mjs", "production"], {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  stdio: "inherit",
});
child.on("exit", code => {
  stopDatabase();
  process.exitCode = code ?? 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
if (process.argv.includes("--open") && process.platform === "win32") {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid port");
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(`http://127.0.0.1:${port}/api/health`)
        .then(r => r.ok)
        .catch(() => false)
    ) {
      spawn(
        "powershell.exe",
        ["-NoProfile", "-Command", `Start-Process 'http://localhost:${port}'`],
        { windowsHide: true, stdio: "ignore" }
      );
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}
