import { beforeEach, describe, expect, it } from "vitest";
import {
  BAD_TOKEN_LIMIT,
  badTokenBlock,
  recordBadToken,
  resetBadTokens,
} from "./badTokenLimit";

beforeEach(resetBadTokens);
const T0 = 1_800_000_000_000;

describe("wrong API tokens per address", () => {
  it("lets an address through until it reaches the limit, then blocks it for the rest of the hour", () => {
    for (let n = 0; n < BAD_TOKEN_LIMIT - 1; n++)
      recordBadToken("203.0.113.9", T0);
    expect(badTokenBlock("203.0.113.9", T0)).toBe(0);
    recordBadToken("203.0.113.9", T0 + 60_000);
    expect(badTokenBlock("203.0.113.9", T0 + 60_000)).toBe(3540);
    expect(badTokenBlock("203.0.113.9", T0 + 3_599_000)).toBe(1);
  });

  it("clears after the hour and does not affect other addresses", () => {
    for (let n = 0; n < BAD_TOKEN_LIMIT; n++) recordBadToken("203.0.113.9", T0);
    expect(badTokenBlock("198.51.100.4", T0)).toBe(0);
    expect(badTokenBlock("203.0.113.9", T0 + 3_600_000)).toBe(0);
    recordBadToken("203.0.113.9", T0 + 3_600_000);
    expect(badTokenBlock("203.0.113.9", T0 + 3_600_001)).toBe(0);
  });

  it("counts callers with no known address together", () => {
    for (let n = 0; n < BAD_TOKEN_LIMIT; n++) recordBadToken(null, T0);
    expect(badTokenBlock(null, T0)).toBeGreaterThan(0);
  });
});
