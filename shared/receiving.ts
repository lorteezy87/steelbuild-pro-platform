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
type Tr = (text: string, vars: Record<string, number>) => string;
const fill: Tr = (text, vars) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => String(vars[k] ?? m));

/** "12 of 14 counted, 2 short". The screens pass their translator; the English text is the lookup key. */
export function receiptSummary(c: ReceiptCount, tr: Tr = fill) {
  const parts = [
    c.piecesExpected > 0
      ? tr("{counted} of {expected} counted", {
          counted: c.piecesCounted,
          expected: c.piecesExpected,
        })
      : tr("{counted} counted", { counted: c.piecesCounted }),
  ];
  if (c.piecesShort) parts.push(tr("{n} short", { n: c.piecesShort }));
  if (c.piecesDamaged) parts.push(tr("{n} damaged", { n: c.piecesDamaged }));
  return parts.join(", ");
}
