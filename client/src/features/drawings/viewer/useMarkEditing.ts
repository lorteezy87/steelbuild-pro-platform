/** What a person does to markups: draw, type, move, restyle, review, copy and paste. Built on useMarkups. */
import type { MarkKind, MarkStatus } from "@shared/marks";
import { fmtDate } from "@/lib/format";
import { useState } from "react";
import {
  lookOf,
  toFrac,
  toPage,
  type Mark,
  type MarkStyle,
  type P2,
} from "./marks";
import { STAMPS, stampBox, stampNote, type StampDef } from "./stamps";
import type { Typing } from "./types";
import type { Markups, NewMark } from "./useMarkups";
import type { ToolStyle } from "./useToolStyles";
import { fitText, fontSize, newCallout, newCloudNote } from "./words";

/** Copied markups, in page units so they keep their real size on another sheet. Kept while the app is open. */
let clipboard: (Omit<NewMark, "points"> & { pts: P2[] })[] = [];
let copiedStyle: ToolStyle | null = null;

export function useMarkEditing({
  marks,
  W,
  H,
  styleFor,
  myName,
  today,
  say,
}: {
  marks: Markups;
  W: number;
  H: number;
  styleFor: (kind: string) => ToolStyle;
  myName: string;
  today: string;
  say: (msg: string) => void;
}) {
  const { picked, add, patch, pick, all, idOf } = marks;
  const [typing, setTyping] = useState<Typing | null>(null);
  const [stamp, setStamp] = useState<StampDef>(STAMPS[0]);
  const frac = (pts: P2[]) => toFrac(pts, W, H);
  const pageOf = (m: Mark) => toPage(m.points, W, H);

  /**
   * A shape has been drawn: save it, or ask for its words. Returns the new markups' ids, or null when words come first.
   */
  const drawn = (kind: MarkKind, pts: P2[]): number[] | null => {
    const s = styleFor(kind);
    if (kind === "stamp")
      return add([
        {
          kind,
          points: frac(stampBox(pts[0], W, H)),
          color: stamp.color,
          note: stampNote(stamp, myName, fmtDate(today, { year: true })),
          style: null,
        },
      ]);
    const type = (at: P2[]) => {
      setTyping({ id: null, kind, pts: at, text: "", ...s });
      return null;
    };
    if (kind === "text" || kind === "note") return type(pts);
    if (kind === "callout") return type(newCallout(pts[0], pts[1], W, H));
    if (kind === "cloudnote") return type(newCloudNote(pts[0], pts[1], W, H));
    return add([{ kind, points: frac(pts), note: null, ...s }]);
  };

  const editText = (m: Mark) =>
    setTyping({
      id: m.id,
      kind: m.kind as MarkKind,
      pts: pageOf(m),
      text: m.note ?? "",
      color: m.color,
      style: m.style,
    });

  const fitted = (
    kind: string,
    pts: P2[],
    text: string,
    style: MarkStyle | null,
    exact = false
  ) => frac(fitText(kind, pts, text, fontSize(W, H, style?.size ?? 1), exact));

  /** Typing is over: save the words. Returns the markup they are on, or null when nothing was kept. */
  const typed = (raw: string): number | null => {
    const t = typing;
    setTyping(null);
    if (!t) return null;
    const text = raw.replace(/\s+$/, "");
    if (t.id != null) {
      const m = all.find(x => x.id === idOf(t.id!));
      if (!m) return null;
      if (!text && m.kind === "text") marks.remove([m]);
      else setNote(m, text);
      return m.id;
    }
    const base = { color: t.color, style: t.style };
    if (text)
      return add([
        {
          ...base,
          kind: t.kind,
          points: fitted(t.kind, t.pts, text, t.style, true),
          note: text,
        },
      ])[0];
    // a cloud is worth keeping without its note; an empty callout, text or pin is not
    return t.kind === "cloudnote"
      ? add([
          {
            ...base,
            kind: "cloud",
            points: frac(t.pts.slice(0, 2)),
            note: null,
          },
        ])[0]
      : null;
  };

  const setNote = (m: Mark, text: string) =>
    patch([m], () => ({
      note: text || null,
      ...(m.kind === "callout" || m.kind === "cloudnote"
        ? { points: fitted(m.kind, pageOf(m), text, m.style) }
        : {}),
    }));

  /** Colour or style on every markup given. A highlight's colour is its fill. */
  const restyle = (
    list: Mark[],
    change: { color?: string; style?: MarkStyle },
    key: string
  ) =>
    patch(
      list,
      m => {
        const style: MarkStyle = {
          ...m.style,
          ...change.style,
          ...(change.color && m.kind === "highlight"
            ? { fill: change.color }
            : {}),
        };
        const styled = !!change.style || m.kind === "highlight";
        return {
          ...(change.color && { color: change.color }),
          ...(styled && { style }),
          ...(change.style?.size !== undefined &&
            (m.kind === "callout" || m.kind === "cloudnote") && {
              points: fitted(m.kind, pageOf(m), m.note ?? "", style),
            }),
        };
      },
      `${key}:${list.map(m => m.id).join()}`
    );

  const review = (list: Mark[], status: MarkStatus) =>
    patch(list, () => ({ status }));

  /** New points (page units) after dragging. */
  const moved = (dragged: Map<number, P2[]>) => {
    // a new markup may have been saved, and given its real id, while it was being dragged
    const to = new Map([...dragged].map(([id, pts]) => [idOf(id), pts]));
    patch(
      all.filter(m => to.has(m.id)),
      m => ({ points: fitted(m.kind, to.get(m.id)!, m.note ?? "", m.style) })
    );
  };

  /** Moves the selection without changing its shape: it stops together at the page's edge. */
  const slide = (list: Mark[], dx: number, dy: number, key?: string) => {
    const pts = list.flatMap(pageOf);
    if (!pts.length) return;
    const xs = pts.map(p => p[0]),
      ys = pts.map(p => p[1]);
    const hold = (d: number, lo: number, hi: number, max: number) =>
      Math.max(Math.min(0, -lo), Math.min(Math.max(0, max - hi), d));
    const x = hold(dx, Math.min(...xs), Math.max(...xs), W),
      y = hold(dy, Math.min(...ys), Math.max(...ys), H);
    patch(
      list,
      m => ({
        points: frac(pageOf(m).map(p => [p[0] + x, p[1] + y] as P2)),
      }),
      key
    );
  };

  /* ---------------- copy and paste ---------------- */

  const lift = (list: Mark[]) =>
    list.map(m => ({
      kind: m.kind as MarkKind,
      pts: pageOf(m),
      color: m.color,
      note: m.note,
      style: m.style,
    }));
  const put = (items: typeof clipboard, dx: number, dy: number) =>
    pick(
      add(
        items.map(({ pts, ...m }) => ({
          ...m,
          points: frac(pts.map(p => [p[0] + dx, p[1] + dy] as P2)),
        }))
      )
    );
  const copy = () => {
    if (!picked.length) return;
    clipboard = lift(picked);
    say(
      `${picked.length === 1 ? "Markup" : picked.length + " markups"} copied.`
    );
  };
  const cut = () => {
    if (!picked.length) return;
    clipboard = lift(picked);
    marks.remove(picked);
  };
  /** Pastes with the copies' top left corner at the pointer, kept on the page. */
  const paste = (at: P2) => {
    if (!clipboard.length) return;
    const pts = clipboard.flatMap(c => c.pts),
      xs = pts.map(p => p[0]),
      ys = pts.map(p => p[1]);
    const x = Math.min(...xs),
      y = Math.min(...ys),
      w = Math.max(...xs) - x,
      h = Math.max(...ys) - y;
    put(
      clipboard,
      Math.max(0, Math.min(at[0], W - w)) - x,
      Math.max(0, Math.min(at[1], H - h)) - y
    );
  };
  const duplicate = () => {
    const d = Math.max(W, H) * 0.012;
    if (picked.length) put(lift(picked), d, d);
  };
  const copyStyle = () => {
    const [m] = picked;
    if (m) copiedStyle = { color: m.color, style: m.style };
  };
  const pasteStyle = () => {
    const s = copiedStyle;
    if (!s) return;
    patch(picked, m => ({
      color: s.color,
      style: m.kind === "highlight" ? { ...s.style, fill: s.color } : s.style,
    }));
  };

  return {
    typing,
    setTyping,
    stamp,
    setStamp,
    drawn,
    editText,
    typed,
    setNote,
    restyle,
    review,
    moved,
    slide,
    copy,
    cut,
    paste,
    duplicate,
    copyStyle,
    pasteStyle,
    canPaste: () => clipboard.length > 0,
    canPasteStyle: () => !!copiedStyle,
  };
}
export type MarkEditing = ReturnType<typeof useMarkEditing>;

/** The colour a markup shows: a highlight's is its fill. */
export const shownColor = (m: Pick<Mark, "kind" | "color" | "style">) =>
  m.kind === "highlight"
    ? (lookOf(m.kind, m.color, m.style).fill ?? m.color)
    : m.color;
