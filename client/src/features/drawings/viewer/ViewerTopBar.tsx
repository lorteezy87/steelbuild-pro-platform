import type { After } from "./viewerShared";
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
import { FILE_TAB } from "@/lib/links";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileDown,
  Maximize,
  PanelLeft,
  Pencil,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type Area } from "./callouts";
import { type Tool } from "./marks";
import { revStateLabel } from "./revs";
import {
  type Place,
  type LoadState,
  TB,
  Sep,
  darkSelect,
} from "./viewerShared";

export function ViewerTopBar({
  back,
  closeOverlay,
  cmp,
  cmpBusy,
  cur,
  downloadOriginal,
  exporting,
  exportPdf,
  fit,
  fwd,
  goBack,
  goFwd,
  goPage,
  hasText,
  hi,
  hits,
  ld,
  narrow,
  onClose,
  openOther,
  overlay,
  pctRef,
  pickTool,
  q,
  r,
  ready,
  revsWithDrawing,
  searchHere,
  setQ,
  setSide,
  setToolsOpen,
  sheet,
  side,
  step,
  toolsOpen,
  warn,
  zoomCenter,
}: {
  back: Place[];
  closeOverlay: () => void;
  cmp: { rev: number; url: string } | null;
  cmpBusy: boolean;
  cur: { sheetId: number; rev: number; page: number };
  downloadOriginal: () => Promise<void>;
  exporting: boolean;
  exportPdf: () => Promise<void>;
  fit: () => void;
  fwd: Place[];
  goBack: () => Promise<void>;
  goFwd: () => Promise<void>;
  goPage: (p: number) => undefined;
  hasText: boolean;
  hi: number;
  hits: Area[];
  ld: LoadState;
  narrow: boolean;
  onClose: () => void;
  openOther: (sid: number, rv?: number, after?: After) => Promise<void>;
  overlay: (n: number | null) => Promise<void>;
  pctRef: React.RefObject<HTMLSpanElement | null>;
  pickTool: (t: Tool) => void;
  q: string;
  r: {
    url: string | null;
    previewUrl: string | null;
    number: number;
    id: number;
    createdAt: Date;
    description: string | null;
    source: string | null;
    createdBy: number | null;
    state: string;
    notes: string | null;
    fileName: string | null;
    mimeType: string | null;
    revDate: string | null;
    readVia: string | null;
    sheetId: number;
    fileKey: string | null;
    size: number | null;
    checkedBy: number | null;
    checkedAt: Date | null;
    issuedBy: number | null;
    issuedAt: string | null;
    previewKey: string | null;
  } | null;
  ready: boolean;
  revsWithDrawing: {
    url: string | null;
    previewUrl: string | null;
    number: number;
    id: number;
    createdAt: Date;
    description: string | null;
    source: string | null;
    createdBy: number | null;
    state: string;
    notes: string | null;
    fileName: string | null;
    mimeType: string | null;
    revDate: string | null;
    readVia: string | null;
    sheetId: number;
    fileKey: string | null;
    size: number | null;
    checkedBy: number | null;
    checkedAt: Date | null;
    issuedBy: number | null;
    issuedAt: string | null;
    previewKey: string | null;
  }[];
  searchHere: () => void;
  setQ: React.Dispatch<React.SetStateAction<string>>;
  setSide: React.Dispatch<React.SetStateAction<string | null>>;
  setToolsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sheet: {
    revs: {
      url: string | null;
      previewUrl: string | null;
      number: number;
      id: number;
      createdAt: Date;
      description: string | null;
      source: string | null;
      createdBy: number | null;
      state: string;
      notes: string | null;
      fileName: string | null;
      mimeType: string | null;
      revDate: string | null;
      readVia: string | null;
      sheetId: number;
      fileKey: string | null;
      size: number | null;
      checkedBy: number | null;
      checkedAt: Date | null;
      issuedBy: number | null;
      issuedAt: string | null;
      previewKey: string | null;
    }[];
    holdRfi: { id: number; label: string; title: string; open: boolean } | null;
    inSetIssue: boolean;
    id: number;
    projectId: number;
    setId: number | null;
    sheetNumber: string;
    sheetKey: string;
    title: string;
    description: string | null;
    sequenceTaskId: number | null;
    status: string;
    holdFrom: string | null;
    holdReason: string | null;
    holdRfiId: number | null;
    ballInCourt: string;
    sentDate: string | null;
    returnedDate: string | null;
    currentRev: number | null;
    createdBy: number | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
  side: string | null;
  step: (d: number) => void;
  toolsOpen: boolean;
  warn: boolean;
  zoomCenter: (f: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--ks-graphite-3)] px-2.5 py-2">
      <TB
        label="Back (Alt+Left)"
        onClick={() => void goBack()}
        disabled={!back.length}
      >
        <ArrowLeft className="size-4" />
      </TB>
      <TB
        label="Forward (Alt+Right)"
        onClick={() => void goFwd()}
        disabled={!fwd.length}
      >
        <ArrowRight className="size-4" />
      </TB>
      <TB
        label={side ? "Hide side panel" : "Show side panel"}
        onClick={() => setSide(side ? null : "sheets")}
        pressed={!!side}
      >
        <PanelLeft className="size-4" />
      </TB>
      {narrow && (
        <TB
          label={toolsOpen ? "Hide markup tools" : "Markup tools"}
          onClick={() => {
            if (toolsOpen) pickTool("pan");
            setToolsOpen(!toolsOpen);
          }}
          pressed={toolsOpen}
        >
          <Pencil className="size-4" />
        </TB>
      )}
      <div className="mx-1.5 flex min-w-0 max-w-[340px] flex-col gap-0.5">
        <span className="num truncate text-[14px] font-semibold leading-tight">
          {sheet ? sheet.sheetNumber : "—"}{" "}
          <span className="font-sans text-[13px] font-normal text-[var(--ks-sidebar-muted)]">
            {sheet?.title ?? ""}
          </span>
        </span>
        {r && (
          <span
            className={cn(
              "text-[11px] font-medium leading-tight",
              warn || r.state === "superseded"
                ? "text-[var(--ks-sidebar-amber)]"
                : "text-[var(--ks-sidebar-muted)]"
            )}
          >
            Rev {r.number} · {revStateLabel(r.state)}
            {ld.pages > 1 ? ` · page ${cur.page} of ${ld.pages}` : ""}
            {ready && ld.kind === "image" ? " · preview image" : ""}
          </span>
        )}
      </div>
      {revsWithDrawing.length > 1 && (
        <select
          aria-label="Revision"
          className={darkSelect}
          value={cur.rev}
          onChange={e => void openOther(cur.sheetId, +e.target.value)}
        >
          {revsWithDrawing.map(x => (
            <option key={x.number} value={x.number}>
              Rev {x.number} · {revStateLabel(x.state).toLowerCase()}
            </option>
          ))}
        </select>
      )}
      <TB label="Previous sheet (Page Up)" onClick={() => step(-1)}>
        <ChevronLeft className="size-4" />
      </TB>
      <TB label="Next sheet (Page Down)" onClick={() => step(1)}>
        <ChevronRight className="size-4" />
      </TB>
      {ld.pages > 1 && (
        <>
          <TB
            label="Previous page"
            onClick={() => goPage(cur.page - 1)}
            disabled={cur.page <= 1}
          >
            <ChevronUp className="size-4" />
          </TB>
          <TB
            label="Next page"
            onClick={() => goPage(cur.page + 1)}
            disabled={cur.page >= ld.pages}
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
      <TB label="Fit sheet (0)" onClick={() => fit()}>
        <Maximize className="size-4" />
      </TB>
      <Sep />
      <form
        role="search"
        className="flex items-center gap-1"
        onSubmit={e => {
          e.preventDefault();
          searchHere();
        }}
      >
        <Search
          className="size-3.5 text-[var(--ks-sidebar-muted)]"
          aria-hidden
        />
        <input
          id="sv-search"
          type="search"
          aria-label="Search this sheet's text"
          placeholder={hasText ? "Search sheet" : "No text to search"}
          disabled={!hasText}
          value={q}
          onChange={e => setQ(e.target.value)}
          className="h-[30px] w-[150px] rounded-[3px] border border-[var(--ks-graphite-3)] bg-[var(--ks-paper)] px-2 text-[12px] text-[var(--ks-ink)] outline-none disabled:opacity-60"
        />
        {hits.length > 0 && (
          <span className="num text-[11px] text-[var(--ks-sidebar-muted)]">
            {hi + 1}/{hits.length}
          </span>
        )}
      </form>
      <span className="ml-auto flex items-center gap-1.5">
        {revsWithDrawing.length > 1 && (
          <select
            aria-label="Overlay another revision"
            className={darkSelect}
            value={cmp ? cmp.rev : ""}
            disabled={cmpBusy || !ready}
            onChange={e =>
              e.target.value === ""
                ? closeOverlay()
                : void overlay(+e.target.value)
            }
          >
            <option value="">{cmpBusy ? "Overlaying…" : "Overlay: off"}</option>
            {revsWithDrawing
              .filter(x => x.number !== cur.rev)
              .map(x => (
                <option key={x.number} value={x.number}>
                  Overlay Rev {x.number}
                </option>
              ))}
          </select>
        )}
        {r && (
          <TB
            label="A PDF of this sheet with its markups drawn in, plus a list of them"
            onClick={() => void exportPdf()}
            disabled={exporting || !ready}
          >
            <FileDown className="size-4" />
            <span className="hidden xl:inline">
              {exporting ? "Making PDF…" : "PDF with markups"}
            </span>
          </TB>
        )}
        {r?.url && (
          <a
            href={r.url}
            onClick={e => {
              e.preventDefault();
              void downloadOriginal();
            }}
            download={r.fileName ?? undefined}
            target={FILE_TAB}
            title="Download the original PDF"
            className="inline-flex h-[30px] items-center gap-1 rounded-[3px] border border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] px-2 text-[12px] font-medium hover:bg-[var(--ks-graphite-3)]"
          >
            <Download className="size-4" />
            <span className="hidden xl:inline">Download</span>
          </a>
        )}
        <button
          type="button"
          aria-label="Close viewer (Esc)"
          onClick={onClose}
          className="inline-flex h-[30px] items-center gap-1 rounded-[3px] border border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] px-3 text-[12px] font-semibold hover:bg-[var(--ks-graphite-3)]"
        >
          <X className="size-4" /> Close
        </button>
      </span>
    </div>
  );
}
