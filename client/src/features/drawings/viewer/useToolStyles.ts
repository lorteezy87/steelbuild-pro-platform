/** The colour and style each tool draws with. Kept in this browser. */
import { zMarkStyle, type MarkKind } from "@shared/marks";
import { useState } from "react";
import { z } from "zod";
import { HIGHLIGHT, MARK_COLORS, type MarkStyle } from "./marks";

export type ToolStyle = { color: string; style: MarkStyle | null };
const KEY = "sbp.viewer.toolStyles";
const zSaved = z.record(
  z.string(),
  z.object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    style: zMarkStyle.nullable(),
  })
);

function read(): Record<string, ToolStyle> {
  try {
    const saved = zSaved.safeParse(
      JSON.parse(localStorage.getItem(KEY) ?? "{}")
    );
    return saved.success ? saved.data : {};
  } catch {
    return {};
  }
}

export function useToolStyles() {
  const [saved, setSaved] = useState(read);
  const styleFor = (kind: string): ToolStyle =>
    saved[kind] ?? {
      color: kind === "highlight" ? HIGHLIGHT : MARK_COLORS[0].hex,
      style: null,
    };
  const setStyleFor = (kind: MarkKind, s: ToolStyle) => {
    const next = { ...saved, [kind]: s };
    setSaved(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private window: the style lasts until the viewer closes */
    }
  };
  return { styleFor, setStyleFor };
}
