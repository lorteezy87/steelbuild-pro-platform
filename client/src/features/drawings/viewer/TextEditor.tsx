/** Typing straight on the sheet. It sits in a layer whose units are page units, so it moves and zooms with the drawing. */
import { useEffect, useRef, useState } from "react";
import { SHEET_FONT } from "./MarkupLayer";
import type { Typing } from "./types";
import { LINE_HEIGHT, TEXT_PAD, fontSize, textBox, textWidth } from "./words";

const MAX = 500;

export function TextEditor({
  typing,
  W,
  H,
  onDone,
}: {
  typing: Typing;
  W: number;
  H: number;
  onDone: (text: string) => void;
}) {
  const [text, setText] = useState(typing.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const born = useRef(0);
  const { kind, pts, color } = typing;
  useEffect(() => {
    born.current = Date.now();
    const el = ref.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  // the box grows with its words
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [text]);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };
  const box = textBox(kind, pts),
    onSheet = kind === "text",
    fs = kind === "note" ? fontSize(W, H) : fontSize(W, H, typing.style?.size);
  const rows = text.split("\n");
  const place = box
    ? { left: box.x, top: box.y, width: box.w, minHeight: box.h }
    : onSheet
      ? {
          left: pts[0][0],
          top: pts[0][1] - fs * 1.1,
          width: Math.max(
            fs * 8,
            ...rows.map(r => textWidth(r, fs * 1.15) + fs * 2)
          ),
        }
      : {
          left: Math.min(pts[0][0] + fs, W - fs * 18),
          top: Math.max(0, pts[0][1] - fs * 3),
          width: fs * 18,
        };
  return (
    <textarea
      ref={ref}
      aria-label={
        kind === "note" ? "Note" : onSheet ? "Text on the sheet" : "Markup text"
      }
      placeholder={kind === "note" ? "Type a note" : "Type here"}
      value={text}
      maxLength={MAX}
      rows={1}
      spellCheck
      onChange={e => setText(e.target.value)}
      onPointerDown={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onContextMenu={e => e.stopPropagation()}
      onKeyDown={e => {
        if (
          e.key === "Escape" ||
          (e.key === "Enter" && (e.ctrlKey || e.metaKey))
        ) {
          e.preventDefault();
          e.stopPropagation();
          finish();
        }
      }}
      onBlur={e => {
        // on a touch screen the tap that placed this also moves the focus, a moment later
        if (!text && Date.now() - born.current < 400) e.target.focus();
        else finish();
      }}
      className="pointer-events-auto absolute resize-none overflow-hidden whitespace-pre-wrap break-words bg-[var(--ks-drawing-paper)] outline-none"
      style={{
        ...place,
        color,
        caretColor: color,
        fontFamily: onSheet ? undefined : SHEET_FONT,
        fontWeight: onSheet ? 600 : 400,
        fontSize: fs,
        lineHeight: LINE_HEIGHT,
        padding: onSheet ? `${fs * 0.1}px 0` : fs * TEXT_PAD,
        boxShadow: `0 0 0 ${fs * 0.08}px ${color}`,
        borderRadius: 0,
      }}
    />
  );
}
