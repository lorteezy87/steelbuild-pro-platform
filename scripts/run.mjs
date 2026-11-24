import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
const root = fileURLToPath(new URL("../", import.meta.url));
const commands = {
  development: [
    "node_modules/tsx/dist/cli.mjs",
    "watch",
    "server/_core/index.ts",
  ],
  production: ["dist/index.js"],
  static: [
    "node_modules/vite/bin/vite.js",
    "--host",
    "127.0.0.1",
    "--port",
    process.env.PORT || "3000",
    "--strictPort",
  ],
};
if (!commands[mode]) throw new Error(`Unknown launch mode: ${mode}`);
const child = spawn(
  process.execPath,
  [...commands[mode], ...process.argv.slice(3)],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: mode === "production" ? "production" : "development",
    },
  }
);
child.on("error", error => {
  console.error(error);
  process.exitCode = 1;
});
child.on("exit", code => {
  process.exitCode = code ?? 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
