/** The strip along the bottom: scale, snapping, the markup table, sheet and page, and zoom. */
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Layers,
  Magnet,
  Maximize,
  Scale,
  SlidersHorizontal,
  Table2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { RefObject } from "react";
import { Sep, TB } from "./chrome";

export function StatusStrip({
  ready,
  canMark,
  scaleLabel,
  onScale,
  snapOn,
  setSnapOn,
  otherRevs,
  setOtherRevs,
  tableOpen,
  setTableOpen,
  markCount,
  propsOpen,
  setPropsOpen,
  saving,
  place,
  step,
  page,
  pages,
  goPage,
  zoomCenter,
  pctRef,
  fit,
}: {
  ready: boolean;
  canMark: boolean;
  /** the page's scale, or null when none is set */
  scaleLabel: string | null;
  onScale: () => void;
  snapOn: boolean;
  setSnapOn: (on: boolean) => void;
  otherRevs: boolean;
  setOtherRevs: (on: boolean) => void;
  tableOpen: boolean;
  setTableOpen: (on: boolean) => void;
  markCount: number;
  propsOpen: boolean;
  setPropsOpen: (on: boolean) => void;
  saving: boolean;
  /** which sheet of how many, e.g. "4 / 41" */
  place: string;
  step: (by: number) => void;
  page: number;
  pages: number;
  goPage: (page: number) => void;
  zoomCenter: (factor: number) => void;
  /** The zoom percentage is written straight into this element. */
  pctRef: RefObject<HTMLSpanElement | null>;
  fit: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Page"
      className="flex flex-wrap items-center gap-1.5 border-t border-[var(--ks-graphite-3)] px-2.5 py-1.5"
    >
      <TB
        label={scaleLabel ? `Scale: ${scaleLabel}` : "Set the page's scale"}
        onClick={onScale}
        disabled={!ready || !canMark}
      >
        <Scale className="size-4" />
        <span className="num max-w-[190px] truncate">
          {scaleLabel ?? "Set scale"}
        </span>
      </TB>
      {canMark && (
        <TB
          label="Snap to the drawing's lines (hold Ctrl to skip)"
          onClick={() => setSnapOn(!snapOn)}
          pressed={snapOn}
        >
          <Magnet className="size-4" />
          <span className="hidden sm:inline">Snap</span>
        </TB>
      )}
      <TB
        label="Markups from other revisions"
        onClick={() => setOtherRevs(!otherRevs)}
        pressed={otherRevs}
      >
        <Layers className="size-4" />
        <span className="hidden xl:inline">Other revisions</span>
      </TB>
      <Sep />
      <TB
        label="Markup table (Ctrl+Shift+L)"
        onClick={() => setTableOpen(!tableOpen)}
        pressed={tableOpen}
      >
        <Table2 className="size-4" />
        <span className="hidden sm:inline">
          Markups <span className="num">{markCount}</span>
        </span>
      </TB>
      <TB
        label="Properties"
        onClick={() => setPropsOpen(!propsOpen)}
        pressed={propsOpen}
      >
        <SlidersHorizontal className="size-4" />
        <span className="hidden xl:inline">Properties</span>
      </TB>
      {saving && (
        <span
          role="status"
          className="text-[12px] text-[var(--ks-sidebar-muted)]"
        >
          Saving…
        </span>
      )}
      <span className="ml-auto flex flex-wrap items-center gap-1.5">
        <TB label="Previous sheet (Page Up)" onClick={() => step(-1)}>
          <ChevronLeft className="size-4" />
        </TB>
        <span className="num hidden min-w-[52px] text-center text-[12px] sm:inline">
          {place}
        </span>
        <TB label="Next sheet (Page Down)" onClick={() => step(1)}>
          <ChevronRight className="size-4" />
        </TB>
        {pages > 1 && (
          <>
            <Sep />
            <TB
              label="Previous page"
              onClick={() => goPage(page - 1)}
              disabled={page <= 1}
            >
              <ChevronUp className="size-4" />
            </TB>
            <span className="num text-[12px]">
              p{page}/{pages}
            </span>
            <TB
              label="Next page"
              onClick={() => goPage(page + 1)}
              disabled={page >= pages}
            >
              <ChevronDown className="size-4" />
            </TB>
          </>
        )}
        <Sep />
        <TB label="Zoom out (-)" onClick={() => zoomCenter(0.8)}>
          <ZoomOut className="size-4" />
        </TB>
        <span
          ref={pctRef}
          className="num min-w-[44px] text-center text-[12px]"
          aria-live="polite"
        />
        <TB label="Zoom in (+)" onClick={() => zoomCenter(1.25)}>
          <ZoomIn className="size-4" />
        </TB>
        <TB label="Fit sheet (0)" onClick={fit}>
          <Maximize className="size-4" />
        </TB>
      </span>
    </div>
  );
}
