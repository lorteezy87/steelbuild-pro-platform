/** The viewer's keyboard. Tool letters come from tools.ts; everything else is here. */
import { useEffect, useRef } from "react";
import { MARK_TOOLS, toolForKey, type Tool } from "./tools";

export type ViewerKeys = {
  /** drops back one step: a point, the tool, the selection, then the viewer */
  escape: () => void;
  /** Enter: ends a shape or edits the selected words. False when it had nothing to do. */
  enter: () => boolean;
  takeBack: () => boolean;
  space: { current: boolean };
  canMark: boolean;
  pickTool: (t: Tool) => void;
  palette: () => void;
  table: () => void;
  undo: () => void;
  redo: () => void;
  copy: () => void;
  cut: () => void;
  paste: () => void;
  duplicate: () => void;
  selectAll: () => void;
  exportPdf: () => void;
  /** Delete the selection. False when nothing is selected. */
  remove: () => boolean;
  /** Arrow keys: move the selection. False when nothing selected can move. */
  nudge: (dx: number, dy: number) => boolean;
  pan: (dx: number, dy: number) => void;
  zoom: (f: number) => void;
  fit: () => void;
  step: (by: number) => void;
  goBack: () => void;
  goFwd: () => void;
};

const TEXTUAL = /^(text|search|number|email|url|tel|password|date|)$/;

export function useViewerKeys(keys: ViewerKeys) {
  const ref = useRef<(e: KeyboardEvent) => void>(() => {});
  const palette = useRef(keys.palette);
  palette.current = keys.palette;
  const spaceKey = keys.space;

  ref.current = e => {
    const t = e.target instanceof HTMLElement ? e.target : null;
    // a menu, a dialog or the palette is open and has the keyboard
    if (
      e.defaultPrevented ||
      t?.closest('[role="menu"],[role="listbox"],[data-slot="dialog-content"]')
    )
      return;
    const textual =
        !!t &&
        (t.isContentEditable ||
          t.tagName === "TEXTAREA" ||
          (t instanceof HTMLInputElement && TEXTUAL.test(t.type))),
      field = textual || !!t?.matches("select,input");
    const done = (used: unknown = true) => {
      if (used !== false) e.preventDefault();
    };
    if (e.key === "Escape") {
      done();
      if (field) return t!.blur();
      if (!e.repeat) keys.escape();
      return;
    }
    if (textual) return;

    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const combos: Record<string, () => void> = {
        z: () => {
          if (e.shiftKey) keys.redo();
          else if (!keys.takeBack()) keys.undo();
        },
        y: keys.redo,
        x: keys.cut,
        v: keys.paste,
        d: keys.duplicate,
        a: keys.selectAll,
        e: keys.exportPdf,
        f: () => document.getElementById("sv-search")?.focus(),
        "0": keys.fit,
        "=": () => keys.zoom(1.25),
        "+": () => keys.zoom(1.25),
        "-": () => keys.zoom(0.8),
      };
      if (k === "l" && e.shiftKey) {
        done();
        return keys.table();
      }
      // words highlighted on the page copy as usual
      if (k === "c") {
        if (window.getSelection()?.toString()) return;
        done();
        return keys.copy();
      }
      if (combos[k]) {
        done();
        combos[k]();
      }
      return;
    }
    if (field) return;
    if (e.key === " ") {
      spaceKey.current = true;
      return done();
    }
    if (e.key === "Enter") {
      // Enter on a button presses the button
      if (!t?.closest("button,a")) done(keys.enter());
      return;
    }
    if (e.altKey && !e.shiftKey) {
      if (e.key === "ArrowLeft") {
        done();
        keys.goBack();
      } else if (e.key === "ArrowRight") {
        done();
        keys.goFwd();
      }
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      done();
      if (!keys.takeBack()) keys.remove();
      return;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const by = arrows[e.key];
    if (by) {
      done();
      const n = e.shiftKey ? 10 : 1;
      if (!keys.nudge(by[0] * n, by[1] * n)) keys.pan(-by[0] * 60, -by[1] * 60);
      return;
    }
    const plain: Record<string, () => void> = {
      "+": () => keys.zoom(1.25),
      "=": () => keys.zoom(1.25),
      "-": () => keys.zoom(0.8),
      "0": keys.fit,
      PageDown: () => keys.step(1),
      PageUp: () => keys.step(-1),
    };
    if (plain[e.key]) {
      done();
      return plain[e.key]();
    }
    const tool = toolForKey(e);
    if (tool && (keys.canMark || VIEW_TOOLS.has(tool.id))) {
      done();
      keys.pickTool(tool.id);
    }
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => ref.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.key !== " ") return;
      spaceKey.current = false;
      const t = e.target as HTMLElement | null;
      // space pans; it must not also press whatever button has focus
      if (
        !t?.closest?.(
          'input,textarea,select,[role="menu"],[role="dialog"] [role="dialog"]'
        )
      )
        e.preventDefault();
    };
    // the app's own Ctrl+K search sits behind the viewer: take the key before it
    const first = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      palette.current();
    };
    window.addEventListener("keydown", first, true);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", first, true);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [spaceKey]);
}

const VIEW_TOOLS = new Set(
  MARK_TOOLS.filter(t => t.group === "view").map(t => t.id)
);
