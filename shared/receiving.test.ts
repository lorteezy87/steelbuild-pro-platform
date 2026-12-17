import { describe, expect, it } from "vitest";
import { receiptSummary, receivedStatus, shortFromCount } from "./receiving";

describe("receiving a load", () => {
  it("works out short from the ticket count, never negative", () => {
    expect(shortFromCount(40, 38)).toBe(2);
    expect(shortFromCount(40, 42)).toBe(0);
  });
  it("marks damaged ahead of short, and clean when nothing is wrong", () => {
    expect(receivedStatus({ piecesShort: 0, piecesDamaged: 0 })).toBe(
      "received"
    );
    expect(receivedStatus({ piecesShort: 2, piecesDamaged: 0 })).toBe(
      "received_short"
    );
    expect(receivedStatus({ piecesShort: 2, piecesDamaged: 1 })).toBe(
      "damaged"
    );
  });
  it("says the count in one line", () => {
    expect(
      receiptSummary({
        piecesExpected: 40,
        piecesCounted: 38,
        piecesShort: 2,
        piecesDamaged: 1,
      })
    ).toBe("38 of 40 counted, 2 short, 1 damaged");
    expect(
      receiptSummary({
        piecesExpected: 0,
        piecesCounted: 12,
        piecesShort: 0,
        piecesDamaged: 0,
      })
    ).toBe("12 counted");
  });
});
