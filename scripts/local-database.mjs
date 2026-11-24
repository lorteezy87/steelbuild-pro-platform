import { spawn } from "node:child_process";
import { createConnection } from "node:net";

export async function startLocalDatabase() {
  const keeper =
    process.platform === "win32"
      ? spawn(
          "wsl",
          [
            "-d",
            "Ubuntu",
            "-u",
            "root",
            "--",
            "bash",
            "-lc",
            "systemctl start mysql && exec sleep infinity",
          ],
          { stdio: "inherit", windowsHide: true }
        )
      : null;
  let failed = false;
  keeper?.on("error", error => {
    failed = true;
    console.error(error.message);
  });
  keeper?.on("exit", () => {
    failed = true;
  });
  const cleanup = () => keeper?.kill();
  process.on("exit", cleanup);
  const url = new URL(process.env.DATABASE_URL);
  for (let i = 0; i < 240; i++) {
    const ready = await new Promise(resolve => {
      const socket = createConnection({
        host: url.hostname,
        port: Number(url.port || 3306),
      });
      socket.setTimeout(500);
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => {
        socket.destroy();
        resolve(false);
      });
      socket.once("timeout", () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (ready) return cleanup;
    if (failed) {
      cleanup();
      throw new Error("Could not start MySQL in Ubuntu.");
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  cleanup();
  throw new Error("Local MySQL did not become available.");
}
