/** Receiving a load at the gate: what the count means for the load's status. */
export type ReceiptCount = {
  piecesExpected: number;
  piecesCounted: number;
  piecesShort: number;
  piecesDamaged: number;
};

/** Short is what the ticket says minus what came off the truck, never below 0. */
export const shortFromCount = (expected: number, counted: number) =>
  Math.max(0, expected - counted);

/** Damaged wins over short: a damaged piece needs the fabricator first. */
export function receivedStatus(
  c: Pick<ReceiptCount, "piecesShort" | "piecesDamaged">
) {
  if (c.piecesDamaged > 0) return "damaged" as const;
  if (c.piecesShort > 0) return "received_short" as const;
  return "received" as const;
}

/** One line for the log and the delivery issue: "38 of 40 counted, 2 short, 1 damaged". */
export function receiptSummary(c: ReceiptCount) {
  const parts = [
    c.piecesExpected > 0
      ? `${c.piecesCounted} of ${c.piecesExpected} counted`
      : `${c.piecesCounted} counted`,
  ];
  if (c.piecesShort) parts.push(`${c.piecesShort} short`);
  if (c.piecesDamaged) parts.push(`${c.piecesDamaged} damaged`);
  return parts.join(", ");
}
