import type { After } from "./viewerShared";
import type { Mark } from "./marks";
import type { ViewerCtx } from "./plugin";
import type { SearchHit } from "./search";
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
import { cn } from "@/lib/utils";
import { Fragment } from "react";
import { type Area, type Link } from "./callouts";
import { type Tool } from "./marks";
import {
  LinksPanel,
  MarksPanel,
  SearchAllPanel,
  SheetsPanel,
  type SearchAll,
} from "./Panels";
import type { ViewerPlugin } from "./plugin";
import { type LoadState } from "./viewerShared";

export function ViewerSidePanel({
  all,
  allMarks,
  allSeq,
  canMark,
  ctxFor,
  cur,
  flashIt,
  follow,
  hasText,
  jobSheets,
  ld,
  links,
  narrow,
  openHit,
  openOther,
  pickMark,
  plugins,
  ready,
  searchAll,
  sel,
  setAll,
  setSide,
  setTool,
  sheet,
  side,
  sideDone,
  tabs,
  tool,
  userName,
  zoomTo,
}: {
  all: SearchAll;
  allMarks: {
    id: number;
    projectId: number;
    sheetId: number;
    rev: number;
    page: number;
    kind: string;
    points: [number, number][];
    color: string;
    note: string | null;
    label: string | null;
    createdBy: number | null;
    createdAt: Date;
    updatedAt: Date;
  }[];
  allSeq: React.RefObject<number>;
  canMark: boolean;
  ctxFor: (p: ViewerPlugin) => ViewerCtx;
  cur: { sheetId: number; rev: number; page: number };
  flashIt: (a: Area) => void;
  follow: (l: Link<number>) => Promise<void>;
  hasText: boolean;
  jobSheets: {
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
  }[];
  ld: LoadState;
  links: Link<number>[];
  narrow: boolean;
  openHit: (h: SearchHit) => Promise<void>;
  openOther: (sid: number, rv?: number, after?: After) => Promise<void>;
  pickMark: (m: Mark) => void;
  plugins: ViewerPlugin[];
  ready: boolean;
  searchAll: () => Promise<void>;
  sel: number | null;
  setAll: React.Dispatch<React.SetStateAction<SearchAll>>;
  setSide: React.Dispatch<React.SetStateAction<string | null>>;
  setTool: React.Dispatch<React.SetStateAction<Tool>>;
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
  side: string;
  sideDone: () => void;
  tabs: { id: string; label: string; n?: number | null }[];
  tool: Tool;
  userName: (id: number | null | undefined) => string;
  zoomTo: (a: Area, room?: number) => void;
}) {
  return (
    <aside
      aria-label="Viewer panel"
      className={cn(
        "z-[4] flex w-[300px] max-w-[85vw] flex-none flex-col border-r border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)]",
        narrow &&
          "absolute inset-y-0 left-0 shadow-[0_6px_24px_rgba(0,0,0,0.35)]"
      )}
    >
      <div
        role="tablist"
        className="flex flex-wrap border-b border-[var(--ks-rule)]"
      >
        {tabs.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={side === t.id}
            onClick={() => {
              setSide(t.id);
              if (tool.startsWith("plugin:") && tool !== "plugin:" + t.id)
                setTool("pan");
            }}
            className={cn(
              "flex-auto border-b-2 px-2 py-2 text-[12px] font-semibold",
              side === t.id
                ? "border-[var(--ks-accent)] text-[var(--ks-ink)]"
                : "border-transparent text-[var(--ks-ink-2)] hover:text-[var(--ks-ink)]"
            )}
          >
            {t.label}
            {t.n != null ? (
              <span className="num ml-1 font-normal">{t.n}</span>
            ) : null}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {side === "sheets" && (
          <SheetsPanel
            sheets={jobSheets}
            currentId={cur.sheetId}
            onOpen={id => {
              sideDone();
              void openOther(id);
            }}
          />
        )}
        {side === "links" && (
          <LinksPanel
            loading={!ready}
            hasText={hasText}
            links={links}
            sheetNumber={sheet?.sheetNumber ?? ""}
            onFollow={l => {
              sideDone();
              void follow(l);
            }}
            onShow={l => {
              sideDone();
              zoomTo(l, 6);
              flashIt(l);
            }}
          />
        )}
        {side === "marks" && (
          <MarksPanel
            marks={allMarks}
            sel={sel}
            page={cur.page}
            pages={ld.pages}
            who={id => userName(id)}
            canMark={canMark}
            onPick={m => {
              sideDone();
              pickMark(m);
            }}
          />
        )}
        {side === "find" && (
          <SearchAllPanel
            all={all}
            onQ={qq => setAll(a => ({ ...a, q: qq }))}
            onRun={() => void searchAll()}
            onStop={() => {
              allSeq.current++;
              setAll(a => ({ ...a, running: false }));
            }}
            onOpen={h => {
              sideDone();
              void openHit(h);
            }}
            at={cur}
          />
        )}
        {plugins.map(
          p =>
            side === p.id &&
            ready && <Fragment key={p.id}>{p.panel(ctxFor(p))}</Fragment>
        )}
      </div>
    </aside>
  );
}
