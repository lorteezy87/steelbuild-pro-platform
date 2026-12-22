import { FILE_TAB } from "@/lib/links";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FileDown,
  PanelLeft,
  Pencil,
  Search,
  X,
} from "lucide-react";
import type { Register } from "../model";
import { type Area } from "./callouts";
import { CMP_BOTH, CMP_NEW, CMP_OLD } from "./compare";
import { type Tool } from "./marks";
import { revStateLabel } from "./revs";
import { TB, Sep, darkSelect } from "./chrome";
import type { LoadState } from "./types";

type Sheet = Register["sheets"][number];
type Rev = Sheet["revs"][number];
type At = { sheetId: number; rev: number; page: number };
type Cmp = { rev: number; url: string } | null;

/** The viewer's top bar: history, sheet and revision, sheet search, overlay, export and close. */
export function ViewerTopBar({
  goBack,
  canBack,
  goFwd,
  canFwd,
  side,
  setSide,
  narrow,
  toolsOpen,
  setToolsOpen,
  pickTool,
  sheet,
  r,
  warn,
  ld,
  cur,
  ready,
  revsWithDrawing,
  openOther,
  searchHere,
  hasText,
  q,
  setQ,
  hits,
  hi,
  cmp,
  cmpBusy,
  closeOverlay,
  overlay,
  exportPdf,
  exporting,
  downloadOriginal,
  onClose,
}: {
  goBack: () => Promise<void>;
  canBack: boolean;
  goFwd: () => Promise<void>;
  canFwd: boolean;
  /** The open side-panel tab, if any. */
  side: string | null;
  setSide: (side: string | null) => void;
  narrow: boolean;
  toolsOpen: boolean;
  setToolsOpen: (open: boolean) => void;
  pickTool: (tool: Tool) => void;
  sheet: Sheet | null;
  /** The revision on screen. */
  r: Rev | null;
  /** The revision on screen is not the current one. */
  warn: boolean;
  ld: LoadState;
  cur: At;
  ready: boolean;
  revsWithDrawing: Rev[];
  openOther: (sheetId: number, rev?: number) => Promise<void>;
  searchHere: () => void;
  hasText: boolean;
  q: string;
  setQ: (q: string) => void;
  hits: Area[];
  hi: number;
  cmp: Cmp;
  cmpBusy: boolean;
  closeOverlay: () => void;
  overlay: (rev: number | null) => Promise<void>;
  exportPdf: () => Promise<void>;
  exporting: boolean;
  downloadOriginal: () => Promise<void>;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--ks-graphite-3)] px-2.5 py-2">
      <TB
        label="Back (Alt+Left)"
        onClick={() => void goBack()}
        disabled={!canBack}
      >
        <ArrowLeft className="size-4" />
      </TB>
      <TB
        label="Forward (Alt+Right)"
        onClick={() => void goFwd()}
        disabled={!canFwd}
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
            if (toolsOpen) pickTool("select");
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
              "text-xs font-medium leading-tight",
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
          className="h-[30px] w-[150px] rounded-[3px] border border-[var(--ks-graphite-3)] bg-[var(--ks-paper)] px-2 text-[12px] text-[var(--ks-ink)] outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ks-sidebar-link)] disabled:opacity-60"
        />
        {hits.length > 0 && (
          <span className="num text-xs text-[var(--ks-sidebar-muted)]">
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

/** The strip under the bars: an out-of-date revision, an overlay's colour key, or a note about the file. */
export function ViewerBanner({
  warn,
  r,
  bare,
  stale,
  current,
  openOther,
  cur,
  cmp,
  closeOverlay,
  note,
}: {
  warn: boolean;
  r: Rev | null;
  /** The current revision when it has no drawing attached. */
  bare: Rev | null;
  stale: boolean;
  current: Rev | null;
  openOther: (sheetId: number, rev?: number) => Promise<void>;
  cur: At;
  cmp: Cmp;
  closeOverlay: () => void;
  note: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-2.5 px-3 py-1.5 text-[12px] font-medium leading-snug",
        warn
          ? "bg-[var(--ks-amber-soft)] text-[var(--ks-amber)]"
          : "bg-[var(--ks-graphite-3)]"
      )}
    >
      {r && bare && (
        <span>{`Rev ${bare.number} is current but has no drawing attached. Showing ${revStateLabel(r.state).toLowerCase()} Rev ${r.number}.`}</span>
      )}
      {stale && r && current && (
        <span>
          Viewing Rev {r.number} ({revStateLabel(r.state).toLowerCase()}).
          Current is Rev {current.number}.{" "}
          <button
            type="button"
            onClick={() => void openOther(cur.sheetId, current.number)}
            className="font-semibold underline"
          >
            Open Rev {current.number}
          </button>
        </span>
      )}
      {cmp && (
        <span>
          Overlay of Rev {cmp.rev} on Rev {cur.rev}:{" "}
          <b>
            <span aria-hidden style={{ color: CMP_OLD }}>
              ■
            </span>{" "}
            only in Rev {cmp.rev}
          </b>{" "}
          ·{" "}
          <b>
            <span aria-hidden style={{ color: CMP_NEW }}>
              ■
            </span>{" "}
            only in Rev {cur.rev}
          </b>{" "}
          ·{" "}
          <b>
            <span aria-hidden style={{ color: CMP_BOTH }}>
              ■
            </span>{" "}
            both
          </b>
          . Aligned by the sheet edges.{" "}
          <button type="button" onClick={closeOverlay} className="underline">
            Turn off
          </button>
        </span>
      )}
      {note && <span>{note}</span>}
    </div>
  );
}
