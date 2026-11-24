import { describe, it, expect } from "vitest";
import { inventoryKey } from "../scripts/preflight-shared-migration";
describe("read-only migration file inventory", () => {
  it("maps same-origin URL-only receipts and inventories remote legacy exposures", () => {
    expect(inventoryKey(null, "/manus-storage/receipts/1/a.pdf")).toEqual({
      key: "receipts/1/a.pdf",
      external: false,
    });
    expect(
      inventoryKey(
        "drawings/1/a.pdf",
        "https://old.example/public.pdf?secret=hidden"
      )
    ).toEqual({ key: "drawings/1/a.pdf", external: true });
    expect(inventoryKey(null, "https://old.example/public.pdf")).toMatchObject({
      key: null,
      external: true,
      error: expect.any(String),
    });
  });
  it("refuses traversal, remote keys, ADS and malformed encoded references", () => {
    for (const key of [
      "../b",
      "https://evil/file",
      "a:stream",
      "a\\b",
      "/root",
      "a/../b",
      "a./b",
    ])
      expect(inventoryKey(key, null).error).toBeTruthy();
    for (const url of [
      "/manus-storage/%2e%2e/b",
      "/manus-storage/%zz",
      "/manus-storage/a%5cb",
    ])
      expect(inventoryKey(null, url).error).toBeTruthy();
  });
});
