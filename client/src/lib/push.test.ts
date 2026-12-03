import { describe, expect, it } from "vitest";
import { keyBytes } from "./push";

describe("push key", () => {
  it("decodes a URL-safe key with or without padding", () => {
    expect([...keyBytes("AQID-_8")]).toEqual([1, 2, 3, 251, 255]);
    expect(
      keyBytes(
        "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U"
      )
    ).toHaveLength(65);
  });
});
