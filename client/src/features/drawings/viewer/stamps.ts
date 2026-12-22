/** Review stamps. A stamp is a markup: it says what a reviewer decided, and never changes the sheet's own status. */
import type { P2 } from "./marks";

export type StampDef = { id: string; text: string; color: string };
export const STAMPS: StampDef[] = [
  { id: "approved", text: "APPROVED", color: "#2F9E44" },
  { id: "noted", text: "APPROVED AS NOTED", color: "#2F9E44" },
  { id: "resubmit", text: "REVISE AND RESUBMIT", color: "#C92A2A" },
  { id: "rejected", text: "REJECTED", color: "#C92A2A" },
  { id: "reviewed", text: "REVIEWED", color: "#1C7ED6" },
  { id: "for-review", text: "FOR REVIEW", color: "#1C7ED6" },
  { id: "field-use", text: "FOR FIELD USE", color: "#2F9E44" },
  { id: "verify", text: "FIELD VERIFY", color: "#E8590C" },
  { id: "not-for-con", text: "NOT FOR CONSTRUCTION", color: "#C92A2A" },
  { id: "as-built", text: "AS-BUILT", color: "#7048E8" },
  { id: "void", text: "VOID", color: "#1B1F23" },
];

/** What the stamp says: its title over who placed it and when. */
export const stampNote = (s: StampDef, name: string, date: string) =>
  `${s.text}\n${name} · ${date}`;

/** A stamp's two corners, centred on a click and kept on the page. */
export function stampBox(at: P2, W: number, H: number): P2[] {
  const w = Math.max(W, H) * 0.15,
    h = w * 0.3,
    x = Math.max(0, Math.min(W - w, at[0] - w / 2)),
    y = Math.max(0, Math.min(H - h, at[1] - h / 2));
  return [
    [x, y],
    [x + w, y + h],
  ];
}
