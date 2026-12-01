/**
 * Sheet viewer (ported from SteelBuild app/viewer.jsx): a full-screen drawing viewer for every sheet in the job's
 * register. Renders the revision's PDF sharp at any zoom (a whole-page image plus, once the view settles, a sharp
 * render of just the visible area), falls back to the stored preview image, links callouts to the sheets and details
 * they reference (callouts.ts), searches the sheet's text and every sheet's, keeps markups and measurements, overlays
 * another revision, exports "PDF with markups", and hosts plugin tabs (plugin.ts).
 *
 * The view transform (k = screen px per page unit, tx/ty = page origin on screen) lives in a ref and is written
 * straight to the DOM, so panning never re-renders anything; the zoom level is committed to state once it settles
 * (stroke widths and tags follow it).
 */
import { authFetch } from "@/lib/authFetch";
import { cn } from "@/lib/utils";
import {
  Cloud,
  Hand,
  Hash,
  Highlighter,
  MapPin,
  MoveUpRight,
  Pencil,
  Pentagon,
  Ruler,
  Scale,
  Square,
  Type,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode } from "react";
import type { Register } from "../model";
import { LOW_MEM, MAX_CANVAS_PX } from "../pdf";
import { type Area } from "./callouts";
import { type MarkKind, type P2, type Tool } from "./marks";
import type { ViewerPlugin } from "./plugin";

export type SheetViewerProps = {
  projectId: number;
  sheets: Register["sheets"];
  sheetId: number;
  rev?: number;
  plugins?: ViewerPlugin[];
  initialTab?: string;
  onClose: () => void;
  onOpenSheet?: (sheetId: number) => void;
};

export type View = { k: number; tx: number; ty: number };

export type Place = { sheetId: number; rev: number; page: number; view: View };

export type After = {
  detail?: string;
  box?: Area;
  focus?: Area;
  view?: View;
  sel?: number;
};

export type LoadState = {
  status: "loading" | "ready" | "error";
  kind: "pdf" | "image";
  W: number;
  H: number;
  pages: number;
  note: string;
  err: string;
};

export type Draft = { kind: Tool; p: P2[] };

export type Pending = { kind: MarkKind | "cal"; p: P2[] };

export const MAX_ZOOM = 40;

export const BASE_PX = Math.min(LOW_MEM ? 6e6 : 12e6, MAX_CANVAS_PX * 0.75);

export const NARROW = 1024;

export const TOOL_ICONS: Record<string, LucideIcon> = {
  pan: Hand,
  note: MapPin,
  cloud: Cloud,
  rect: Square,
  arrow: MoveUpRight,
  pen: Pencil,
  text: Type,
  highlight: Highlighter,
  length: Ruler,
  area: Pentagon,
  count: Hash,
  cal: Scale,
};

export const LOADING: LoadState = {
  status: "loading",
  kind: "pdf",
  W: 0,
  H: 0,
  pages: 1,
  note: "",
  err: "",
};

export async function loadImage(url: string, signal: AbortSignal) {
  const response = await authFetch(url, { signal });
  if (!response.ok)
    throw new Error(`Could not load the drawing (${response.status})`);
  const blob = await response.blob();
  signal.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  const im = new Image();
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<HTMLImageElement>((res, rej) => {
      onAbort = () => {
        im.src = "";
        rej(new DOMException("Image load cancelled", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      im.onload = () => res(im);
      im.onerror = () => rej(new Error("Image did not load"));
      im.src = objectUrl;
    });
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    im.onload = im.onerror = null;
    // Once decoded the canvas can use the image without keeping its blob URL alive.
    // Errors, navigation and unmount cancellation all pass through this cleanup too.
    URL.revokeObjectURL(objectUrl);
  }
}

/* ------------------------------------------------------------------ */
/* Small chrome                                                        */
/* ------------------------------------------------------------------ */

export function TB({
  label,
  onClick,
  pressed,
  disabled,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed == null ? undefined : pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-[30px] min-w-[30px] items-center justify-center gap-1 rounded-[3px] border px-2 text-[12px] font-medium text-[var(--ks-solid-ink)]",
        pressed
          ? "border-[var(--ks-accent)] bg-[var(--ks-sidebar-selected)]"
          : "border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] hover:bg-[var(--ks-graphite-3)]",
        disabled && "cursor-default opacity-40 hover:bg-[var(--ks-graphite-2)]",
        className
      )}
    >
      {children}
    </button>
  );
}

export const Sep = () => (
  <span className="mx-1 h-[22px] w-px bg-[var(--ks-graphite-3)]" />
);

export const darkSelect =
  "h-[30px] rounded-[3px] border border-[var(--ks-graphite-3)] bg-[var(--ks-paper)] px-1.5 text-[12px] font-medium text-[var(--ks-ink)]";
