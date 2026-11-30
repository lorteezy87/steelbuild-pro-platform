import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FileStore } from "../fileStore";
import { placeRestoredFiles } from "./importBackup";

/** Stands in for the bucket: remembers each object's size by its full key. */
function fakeStore(initial: Record<string, number> = {}) {
  const objects = new Map(Object.entries(initial));
  const store = {
    bucket: "test",
    client: {
      send: async (command: {
        input: {
          Key: string;
          ContentLength: number;
          Body?: { destroy?: () => void };
        };
      }) => {
        command.input.Body?.destroy?.();
        objects.set(command.input.Key, command.input.ContentLength);
        return {};
      },
    },
    list: async (companyId: string) =>
      Array.from(objects.entries())
        .filter(([key]) => key.startsWith(`companies/${companyId}/`))
        .map(([key, size]) => ({
          key: key.slice(`companies/${companyId}/`.length),
          size,
        })),
    size: async (companyId: string, key: string) =>
      objects.get(`companies/${companyId}/${key}`) ?? 0,
  };
  return { store: store as unknown as FileStore, objects };
}

describe("placing restored files in object storage", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "sbp-place-"));
    await mkdir(path.join(root, "documents", "1"), { recursive: true });
    await writeFile(path.join(root, "documents", "1", "plan.pdf"), "12345");
    await writeFile(path.join(root, "logo.png"), "abc");
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("uploads every restored file under the company and keeps the local copy on a server with a disk", async () => {
    const { store, objects } = fakeStore();
    const lines: string[] = [];
    const result = await placeRestoredFiles(store, "drill", root, {
      diskless: false,
      log: line => lines.push(line),
    });
    expect(result.copied).toBe(2);
    expect(objects.get("companies/drill/documents/1/plan.pdf")).toBe(5);
    expect(objects.get("companies/drill/logo.png")).toBe(3);
    expect((await readdir(root)).sort()).toEqual(["documents", "logo.png"]);
    expect(lines.join("\n")).toContain("2 uploaded");
  });

  it("removes the local copy on a no-disk server once the bucket has it", async () => {
    const { store, objects } = fakeStore();
    await placeRestoredFiles(store, "drill", root, { diskless: true });
    expect(objects.size).toBe(2);
    expect(await readdir(root)).toEqual([]);
  });

  it("is safe to run again: files already stored are counted, not uploaded twice", async () => {
    const { store } = fakeStore({ "companies/drill/logo.png": 3 });
    const result = await placeRestoredFiles(store, "drill", root, {
      diskless: false,
    });
    expect(result).toMatchObject({ copied: 1, present: 1 });
  });

  // Windows cannot create a file with a backslash in its name, so this case cannot arise there.
  it.skipIf(process.platform === "win32")(
    "stops, and keeps the local copy, when a file has a name the bucket cannot hold",
    async () => {
      await writeFile(path.join(root, "bad\\name.pdf"), "x");
      const { store } = fakeStore();
      await expect(
        placeRestoredFiles(store, "drill", root, { diskless: true })
      ).rejects.toThrow(/cannot hold/);
      expect((await readdir(root)).length).toBeGreaterThan(0);
    }
  );
});
