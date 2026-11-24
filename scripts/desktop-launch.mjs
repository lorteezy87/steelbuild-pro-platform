import { spawn } from "node:child_process";
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import dotenv from "dotenv";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
dotenv.config({ path: path.join(root, ".env"), quiet: true });
const port = Number(process.env.PORT || 3107);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid local port");
const url = `http://localhost:${port}`;
const data = path.resolve(process.env.LOCAL_DATA_DIR || "local-data");
const lockPath = path.join(data, "desktop-start.lock");
const pause = () => new Promise(resolve => setTimeout(resolve, 500));
async function ready() {
  try {
    const response = await fetch(`${url}/api/local/status`, {
      signal: AbortSignal.timeout(1500),
    });
    const body = await response.json();
    return response.ok && typeof body.setup === "boolean";
  } catch {
    return false;
  }
}
function openBrowser() {
  spawn(
    "powershell.exe",
    ["-NoProfile", "-Command", `Start-Process '${url}'`],
    { windowsHide: true, stdio: "ignore" }
  ).unref();
}
let ownsLock = false;
try {
  await mkdir(data, { recursive: true });
  if (await ready()) {
    openBrowser();
    process.exit(0);
  }
  // Serialize rapid double-clicks while WSL and MySQL start.
  for (let i = 0; i < 240; i++) {
    try {
      const lock = await open(lockPath, "wx");
      await lock.writeFile(String(process.pid));
      await lock.close();
      ownsLock = true;
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (await ready()) {
        openBrowser();
        process.exit(0);
      }
      const modified = await stat(lockPath).then(
        s => s.mtimeMs,
        () => Date.now()
      );
      const age = Date.now() - modified;
      const owner = Number(await readFile(lockPath, "utf8").catch(() => ""));
      let ownerGone = false;
      if (Number.isInteger(owner) && owner > 0) {
        try {
          process.kill(owner, 0);
        } catch (error) {
          ownerGone = error.code === "ESRCH";
        }
      }
      // A reboot can leave a lock behind. Do not wait three minutes for it.
      const beforeBoot = modified < Date.now() - os.uptime() * 1000 - 2000;
      if (beforeBoot || ownerGone || age > 300_000)
        await unlink(lockPath).catch(() => {});
      await pause();
    }
  }
  if (!ownsLock)
    throw new Error(
      "Another launch is still in progress. Please try again in a minute."
    );
  if (!(await ready())) {
    const output = await open(path.join(data, "desktop-server.log"), "a");
    const errors = await open(path.join(data, "desktop-server-error.log"), "a");
    const child = spawn(process.execPath, ["scripts/start-local.mjs"], {
      cwd: root,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", output.fd, errors.fd],
    });
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    child.unref();
    await output.close();
    await errors.close();
    for (let i = 0; i < 240 && !(await ready()); i++) await pause();
    if (!(await ready()))
      throw new Error(
        "The local services could not start. Check desktop-server-error.log in the app local-data folder."
      );
  }
  openBrowser();
} catch (error) {
  const message = `SteelBuild Pro could not start. ${error.message}`.replaceAll(
    "'",
    "''"
  );
  spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${message}', 'SteelBuild Pro')`,
    ],
    { windowsHide: true, stdio: "ignore" }
  ).unref();
  process.exitCode = 1;
} finally {
  if (ownsLock) await unlink(lockPath).catch(() => {});
}
