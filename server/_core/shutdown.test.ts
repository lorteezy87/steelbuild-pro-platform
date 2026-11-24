import { createServer, get } from "http";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { installGracefulShutdown } from "./shutdown";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach(fn => fn());
});

async function listen(handler: Parameters<typeof createServer>[1]) {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => server.close());
  return { server, port: (server.address() as AddressInfo).port };
}

describe("graceful shutdown", () => {
  it("lets a request in progress finish, refuses new ones, then exits 0", async () => {
    let release!: () => void;
    const { server, port } = await listen((_req, res) => {
      release = () => res.end("saved");
    });
    const exits: number[] = [];
    const logs: string[] = [];
    const control = installGracefulShutdown(server, {
      exit: code => exits.push(code),
      log: m => logs.push(m),
      signals: [],
    });
    cleanup.push(control.dispose);

    const body = new Promise<string>((resolve, reject) => {
      get({ port, host: "127.0.0.1", agent: false }, res => {
        let text = "";
        res.on("data", c => (text += c));
        res.on("end", () => resolve(text));
      }).on("error", reject);
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    control.shutdown("SIGTERM");
    expect(control.isClosing()).toBe(true);
    expect(exits).toEqual([]);

    const refused = await new Promise<boolean>(resolve => {
      get({ port, host: "127.0.0.1", agent: false }, () => resolve(false)).on(
        "error",
        () => resolve(true)
      );
    });
    expect(refused).toBe(true);

    release();
    expect(await body).toBe("saved");
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(exits).toEqual([0]);
    expect(logs.join("\n")).toMatch(/all requests finished/);
  });

  it("exits 1 when requests outlast the grace period", async () => {
    const { server, port } = await listen(() => {
      /* never answers */
    });
    const exits: number[] = [];
    const control = installGracefulShutdown(server, {
      timeoutMs: 60,
      exit: code => exits.push(code),
      log: () => {},
      signals: [],
    });
    cleanup.push(control.dispose);
    const request = get({ port, host: "127.0.0.1", agent: false }, () => {}).on(
      "error",
      () => {}
    );
    cleanup.push(() => request.destroy());
    await new Promise(resolve => setTimeout(resolve, 30));
    control.shutdown("SIGTERM");
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(exits).toEqual([1]);
  });

  it("exits at once on a second signal", async () => {
    const { server, port } = await listen(() => {});
    const exits: number[] = [];
    const control = installGracefulShutdown(server, {
      timeoutMs: 5_000,
      exit: code => exits.push(code),
      log: () => {},
      signals: [],
    });
    cleanup.push(control.dispose);
    const request = get({ port, host: "127.0.0.1", agent: false }, () => {}).on(
      "error",
      () => {}
    );
    cleanup.push(() => request.destroy());
    await new Promise(resolve => setTimeout(resolve, 30));
    control.shutdown("SIGTERM");
    control.shutdown("SIGTERM");
    expect(exits).toEqual([1]);
  });

  it("exits 1 after finishing requests when stopping because of a fault", async () => {
    const { server } = await listen(() => {});
    const exits: number[] = [];
    const control = installGracefulShutdown(server, {
      exit: code => exits.push(code),
      log: () => {},
      signals: [],
    });
    cleanup.push(control.dispose);
    control.shutdown("uncaughtException", 1);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(exits).toEqual([1]);
  });
});
