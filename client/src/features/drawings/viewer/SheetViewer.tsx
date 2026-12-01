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
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type PageText, type Seg } from "../pdf";
import { type Area, type Box, type Link, type PrintedScale } from "./callouts";
import { card, MarkCard, OverlayKey } from "./MarkCard";
import {
  MARK_COLORS,
  POLY,
  fpuOf,
  mayChange,
  type P2,
  type Tool,
} from "./marks";
import { SEARCH_IDLE, type SearchAll } from "./Panels";
import type { ViewerPlugin } from "./plugin";
import { revStateLabel, sheetIndex, sortSheets, viewRev } from "./revs";
import {
  type SheetViewerProps,
  type View,
  type Place,
  type LoadState,
  type Draft,
  type Pending,
  NARROW,
  LOADING,
} from "./viewerShared";
import { useViewerInput } from "./useViewerInput";
import { useMarkActions } from "./useMarkActions";
import { useViewerNavigation } from "./useViewerNavigation";
import { useSheetCanvas } from "./useSheetCanvas";
import { ViewerTopBar } from "./ViewerTopBar";
import { ViewerToolBar } from "./ViewerToolBar";
import { ViewerSidePanel } from "./ViewerSidePanel";
import { MarkupOverlay } from "./MarkupOverlay";
import { MarkPrompt } from "./MarkPrompt";
export type { SheetViewerProps } from "./viewerShared";

/* ------------------------------------------------------------------ */
/* Viewer                                                              */
/* ------------------------------------------------------------------ */

export function SheetViewer({
  projectId,
  sheets,
  sheetId,
  rev: initialRev,
  plugins = [],
  initialTab,
  onClose,
  onOpenSheet,
}: SheetViewerProps) {
  const { userName, today } = useRefData();
  const utils = trpc.useUtils();

  // ---------- what is shown ----------
  const [cur, setCur] = useState<{
    sheetId: number;
    rev: number;
    page: number;
  }>({ sheetId, rev: initialRev ?? -1, page: 1 });
  const [ld, setLd] = useState<LoadState>(LOADING);
  const [links, setLinks] = useState<Link<number>[]>([]);
  const [printed, setPrinted] = useState<PrintedScale[]>([]);
  const [hasText, setHasText] = useState(false);
  const [k, setK] = useState(1);
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < NARROW
  );
  const [side, setSide] = useState<string | null>(
    () =>
      initialTab ??
      (typeof window !== "undefined" && window.innerWidth < NARROW
        ? null
        : "sheets")
  );
  const [toolsOpen, setToolsOpen] = useState(false);
  const [back, setBack] = useState<Place[]>([]);
  const [fwd, setFwd] = useState<Place[]>([]);
  const [msg, setMsg] = useState("");
  const [flash, setFlash] = useState<Area | null>(null);
  const [hover, setHover] = useState(-1);
  // ---------- markups ----------
  const [tool, setTool] = useState<Tool>("pan");
  const [color, setColor] = useState<string>(MARK_COLORS[0].hex);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cursor, setCursor] = useState<P2 | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [label, setLabel] = useState("");
  const [sel, setSel] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ id: number; pts: P2[] } | null>(null);
  const [otherRevs, setOtherRevs] = useState(false);
  // ---------- search, overlay, export ----------
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Area[]>([]);
  const [hi, setHi] = useState(-1);
  const [all, setAll] = useState<SearchAll>(SEARCH_IDLE);
  const [cmp, setCmp] = useState<{ rev: number; url: string } | null>(null);
  const [cmpBusy, setCmpBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [mods, setMods] = useState<Record<string, Record<string, unknown>>>({});

  // ---------- refs ----------
  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const hiRef = useRef<HTMLCanvasElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const viewRef = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const dimsRef = useRef({ W: 0, H: 0, kind: "pdf" as "pdf" | "image" });
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const imageLoadRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<unknown[]>([]);
  const boxesRef = useRef<Box[]>([]);
  const bsRef = useRef(1);
  const baseTask = useRef<RenderTask | null>(null);
  const hiTask = useRef<RenderTask | null>(null);
  const hiKey = useRef("");
  /** the view the sharp layer was drawn for: while only panning it slides along instead of disappearing */
  const hiView = useRef<{
    k: number;
    tx: number;
    ty: number;
    cw: number;
    ch: number;
  } | null>(null);
  const seqRef = useRef(0);
  const allSeq = useRef(0);
  const deadRef = useRef(false);
  const fitPending = useRef(true);
  const settleT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const msgT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flashT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const segsC = useRef<{ page: PDFPageProxy; p: Promise<Seg[]> } | null>(null);
  const textC = useRef<{ page: PDFPageProxy; p: Promise<PageText[]> } | null>(
    null
  );
  const ptrs = useRef(new Map<number, [number, number]>());
  const dragRef = useRef<{
    x: number;
    y: number;
    tx: number;
    ty: number;
    moved: boolean;
    pan: boolean;
  } | null>(null);
  const pinchRef = useRef<{
    d: number;
    k: number;
    tx: number;
    ty: number;
    cx: number;
    cy: number;
  } | null>(null);
  const editRef = useRef<{
    id: number;
    kind: string;
    mode: "move" | "h";
    i: number;
    p0: P2;
    pts: P2[];
  } | null>(null);
  const editPts = useRef<P2[] | null>(null);
  const modEdit = useRef<{ plugin: ViewerPlugin; handle: unknown } | null>(
    null
  );
  const spaceRef = useRef(false);
  const cmpUrl = useRef<string | null>(null);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;

  // ---------- derived ----------
  const sheet = sheets.find(s => s.id === cur.sheetId) ?? null;
  const r = sheet ? (sheet.revs.find(x => x.number === cur.rev) ?? null) : null;
  const jobSheets = useMemo(() => sortSheets(sheets), [sheets]);
  const index = useMemo(() => sheetIndex(sheets), [sheets]);
  const indexRef = useRef(index);
  indexRef.current = index;
  const ready = ld.status === "ready";
  const { W, H } = ld;
  const revsWithDrawing = sheet
    ? sheet.revs
        .filter(x => x.url || x.previewUrl)
        .sort((a, b) => b.number - a.number)
    : [];
  const issued = sheet?.revs.find(x => x.state === "issued") ?? null;
  const bare = issued && !issued.url && !issued.previewUrl ? issued : null;
  const current = !bare && sheet ? viewRev(sheet) : null;
  const stale = !!(r && current && r.number !== current.number);

  const marksQ = trpc.drawings.marks.useQuery(
    { sheetId: cur.sheetId },
    { staleTime: 15_000 }
  );
  const md = marksQ.data;
  const canMark = !!md?.canMark;
  const canEdit = !!md?.canEdit;
  const me = md?.me ?? -1;
  const allMarks = md?.marks ?? [];
  const marks = useMemo(
    () =>
      ready
        ? allMarks.filter(
            m =>
              m.points.length &&
              m.page === cur.page &&
              (otherRevs || m.rev === cur.rev)
          )
        : [],
    [allMarks, ready, cur.page, cur.rev, otherRevs]
  );
  const scaleRow =
    md?.scales.find(s => s.rev === cur.rev && s.page === cur.page) ?? null;
  const fpu = fpuOf(scaleRow, W);
  const selM = sel != null ? (allMarks.find(m => m.id === sel) ?? null) : null;
  const mayEditSel = !!selM && mayChange(selM, me, canMark, canEdit);

  const saveM = trpc.drawings.saveMark.useMutation();
  const removeM = trpc.drawings.removeMark.useMutation();
  const scaleM = trpc.drawings.setScale.useMutation();
  const refreshMarks = useCallback(
    (sid: number) => utils.drawings.marks.invalidate({ sheetId: sid }),
    [utils]
  );

  const say = useCallback((m: string) => {
    setMsg(m);
    clearTimeout(msgT.current);
    msgT.current = setTimeout(() => setMsg(""), 6000);
  }, []);
  const flashIt = useCallback((a: Area) => {
    setFlash(a);
    clearTimeout(flashT.current);
    flashT.current = setTimeout(() => setFlash(null), 2200);
  }, []);
  const {
    fit,
    applyView,
    goDetail,
    open,
    zoomTo,
    dropCmp,
    sharpen,
    fitK,
    toPagePt,
    zoomAt,
    zoomCenter,
  } = useSheetCanvas({
    allSeq,
    baseRef,
    baseTask,
    boxesRef,
    boxRef,
    bsRef,
    cmpUrl,
    deadRef,
    dimsRef,
    docRef,
    fitPending,
    flashIt,
    flashT,
    hiKey,
    hiRef,
    hiTask,
    hiView,
    imageLoadRef,
    indexRef,
    initialRev,
    itemsRef,
    msgT,
    onOpenSheet,
    pageRef,
    pctRef,
    say,
    segsC,
    seqRef,
    setCmp,
    setCur,
    setDraft,
    setEdit,
    setFlash,
    setHasText,
    setHi,
    setHits,
    setHover,
    setK,
    setLd,
    setLinks,
    setMods,
    setPending,
    setPrinted,
    setSel,
    settleT,
    sheetId,
    sheetsRef,
    stageRef,
    svgRef,
    textC,
    viewRef,
  });

  // refit or resharpen when the drawing area changes size; narrow layout on small screens
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (fitPending.current) fit();
      else {
        const v = viewRef.current;
        applyView(v.k, v.tx, v.ty);
      }
    });
    ro.observe(el);
    const onResize = () => setNarrow(window.innerWidth < NARROW);
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [fit, applyView]);
  const {
    ctxFor,
    here,
    pushBack,
    follow,
    goBack,
    goFwd,
    P2pt,
    pluginOfTool,
    ptP2,
    step,
    activePlugin,
    openOther,
    goPage,
    searchHere,
    searchAll,
    openHit,
  } = useViewerNavigation({
    all,
    allSeq,
    applyView,
    back,
    boxesRef,
    cur,
    dimsRef,
    flashIt,
    fwd,
    goDetail,
    H,
    hi,
    hits,
    itemsRef,
    jobSheets,
    k,
    ld,
    mods,
    open,
    pageRef,
    plugins,
    projectId,
    q,
    ready,
    say,
    segsC,
    setAll,
    setBack,
    setFwd,
    setHi,
    setHits,
    setMods,
    sheet,
    side,
    textC,
    viewRef,
    W,
    zoomTo,
  });
  const {
    delMark,
    finishPoly,
    saveFields,
    startPending,
    closeOverlay,
    overlay,
    exportPdf,
    downloadOriginal,
    clearScale,
    saveScale,
    pickMark,
    commitPending,
  } = useMarkActions({
    applyView,
    canEdit,
    canMark,
    cmpUrl,
    color,
    ctxFor,
    cur,
    deadRef,
    dimsRef,
    draft,
    dropCmp,
    exporting,
    fpu,
    H,
    here,
    hiRef,
    label,
    ld,
    marks,
    me,
    open,
    pageRef,
    pending,
    plugins,
    pushBack,
    r,
    ready,
    refreshMarks,
    removeM,
    saveM,
    say,
    scaleM,
    seqRef,
    setCmp,
    setCmpBusy,
    setCursor,
    setDraft,
    setExporting,
    setLabel,
    setPending,
    setSel,
    setTool,
    sharpen,
    sheet,
    today,
    userName,
    utils,
    viewRef,
    W,
    zoomTo,
  });
  const { onDown, onMove, onUp, onDouble } = useViewerInput({
    allMarks,
    applyView,
    boxRef,
    canMark,
    ctxFor,
    cur,
    delMark,
    dimsRef,
    draft,
    dragRef,
    editPts,
    editRef,
    finishPoly,
    fit,
    fitK,
    fitPending,
    follow,
    goBack,
    goFwd,
    H,
    hover,
    links,
    marks,
    mayEditSel,
    modEdit,
    narrow,
    onClose,
    P2pt,
    pending,
    pinchRef,
    pluginOfTool,
    plugins,
    ptP2,
    ptrs,
    ready,
    saveFields,
    sel,
    selM,
    setCursor,
    setDraft,
    setEdit,
    setHover,
    setLabel,
    setPending,
    setSel,
    setSide,
    setTool,
    side,
    spaceRef,
    startPending,
    step,
    tool,
    toPagePt,
    viewRef,
    W,
    zoomAt,
    zoomCenter,
  });

  /* ---------------- render ---------------- */

  /** on a narrow screen the side panel covers the drawing: it closes once something in it was picked */
  const sideDone = () => {
    if (narrow) setSide(null);
  };
  const pickTool = (t: Tool) => {
    setTool(t);
    setSel(null);
    setDraft(null);
  };
  const v0 = viewRef.current;
  const stageT = `translate(${v0.tx}px,${v0.ty}px) scale(${v0.k})`;
  const sw = 1.6 / k;
  const showHandles =
    selM && mayEditSel && tool === "pan" && marks.some(m => m.id === selM.id);
  const draftShown = draft
    ? {
        ...draft,
        p: draft.kind === "area" && cursor ? [...draft.p, cursor] : draft.p,
      }
    : null;
  const tabs: { id: string; label: string; n?: number | null }[] = [
    { id: "sheets", label: "Sheets", n: jobSheets.length },
    { id: "links", label: "Links", n: ready && hasText ? links.length : null },
    { id: "marks", label: "Markups", n: allMarks.length },
    ...plugins.map(p => ({
      id: p.id,
      label: p.label,
      n: ready && p.count ? p.count(ctxFor(p)) : null,
    })),
    { id: "find", label: "Search all" },
  ];
  const warn = stale || (!!r && !!bare);
  const pluginTool = activePlugin?.tool ?? null;
  const pluginToolOn =
    !!activePlugin &&
    !!pluginTool &&
    ready &&
    pluginTool.may(ctxFor(activePlugin));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Drawing viewer${sheet ? " · " + sheet.sheetNumber : ""}`}
      className="fixed inset-0 z-[45] flex flex-col bg-[var(--ks-graphite)] text-[var(--ks-solid-ink)]"
    >
      {/* top bar */}
      <ViewerTopBar
        back={back}
        closeOverlay={closeOverlay}
        cmp={cmp}
        cmpBusy={cmpBusy}
        cur={cur}
        downloadOriginal={downloadOriginal}
        exporting={exporting}
        exportPdf={exportPdf}
        fit={fit}
        fwd={fwd}
        goBack={goBack}
        goFwd={goFwd}
        goPage={goPage}
        hasText={hasText}
        hi={hi}
        hits={hits}
        ld={ld}
        narrow={narrow}
        onClose={onClose}
        openOther={openOther}
        overlay={overlay}
        pctRef={pctRef}
        pickTool={pickTool}
        q={q}
        r={r}
        ready={ready}
        revsWithDrawing={revsWithDrawing}
        searchHere={searchHere}
        setQ={setQ}
        setSide={setSide}
        setToolsOpen={setToolsOpen}
        sheet={sheet}
        side={side}
        step={step}
        toolsOpen={toolsOpen}
        warn={warn}
        zoomCenter={zoomCenter}
      />

      {/* tool bar */}
      {(!narrow || toolsOpen) && (
        <ViewerToolBar
          activePlugin={activePlugin}
          canMark={canMark}
          clearScale={clearScale}
          color={color}
          fpu={fpu}
          md={md}
          otherRevs={otherRevs}
          pickTool={pickTool}
          pluginTool={pluginTool}
          pluginToolOn={pluginToolOn}
          printed={printed}
          saveScale={saveScale}
          scaleRow={scaleRow}
          setColor={setColor}
          setOtherRevs={setOtherRevs}
          tool={tool}
        />
      )}

      {/* banner */}
      {ready && (warn || ld.note || cmp) && (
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
                className="font-bold underline"
              >
                Open Rev {current.number}
              </button>
            </span>
          )}
          {cmp && (
            <OverlayKey
              oldRev={cmp.rev}
              newRev={cur.rev}
              onClose={closeOverlay}
            />
          )}
          {ld.note && <span>{ld.note}</span>}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* side panel */}
        {side && (
          <ViewerSidePanel
            all={all}
            allMarks={allMarks}
            allSeq={allSeq}
            canMark={canMark}
            ctxFor={ctxFor}
            cur={cur}
            flashIt={flashIt}
            follow={follow}
            hasText={hasText}
            jobSheets={jobSheets}
            ld={ld}
            links={links}
            narrow={narrow}
            openHit={openHit}
            openOther={openOther}
            pickMark={pickMark}
            plugins={plugins}
            ready={ready}
            searchAll={searchAll}
            sel={sel}
            setAll={setAll}
            setSide={setSide}
            setTool={setTool}
            sheet={sheet}
            side={side}
            sideDone={sideDone}
            tabs={tabs}
            tool={tool}
            userName={userName}
            zoomTo={zoomTo}
          />
        )}

        {/* drawing */}
        <div
          ref={boxRef}
          tabIndex={0}
          aria-label="Drawing. Drag to pan, wheel or + and - to zoom, arrow keys to move."
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={onDouble}
          className="relative min-w-0 flex-1 touch-none overflow-hidden bg-[var(--ks-graphite-3)] outline-none"
          style={{
            cursor:
              tool !== "pan" ? "crosshair" : hover >= 0 ? "pointer" : "grab",
          }}
        >
          <div
            ref={stageRef}
            className="absolute left-0 top-0 origin-top-left"
            style={{
              width: W || 1,
              height: H || 1,
              transform: stageT,
              visibility: ready ? "visible" : "hidden",
              boxShadow: "0 0 0 1px var(--ks-graphite-3)",
            }}
          >
            <canvas
              ref={baseRef}
              className="absolute inset-0 bg-[var(--ks-drawing-paper)]"
              style={{ width: W || 1, height: H || 1 }}
            />
            {cmp && (
              <img
                alt=""
                src={cmp.url}
                className="absolute inset-0 bg-[var(--ks-drawing-paper)]"
                style={{ width: W, height: H }}
              />
            )}
          </div>
          <canvas
            ref={hiRef}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 h-full w-full"
            style={{ display: "none" }}
          />
          <MarkupOverlay
            color={color}
            ctxFor={ctxFor}
            cur={cur}
            draftShown={draftShown}
            edit={edit}
            flash={flash}
            fpu={fpu}
            H={H}
            hi={hi}
            hits={hits}
            hover={hover}
            k={k}
            label={label}
            links={links}
            marks={marks}
            pending={pending}
            plugins={plugins}
            ready={ready}
            sel={sel}
            selM={selM}
            showHandles={showHandles}
            stageT={stageT}
            svgRef={svgRef}
            sw={sw}
            W={W}
          />
          {ld.status === "loading" && (
            <div
              role="status"
              className="absolute inset-0 grid place-items-center text-[13px] font-medium text-[var(--ks-sidebar-muted)]"
            >
              <span className="animate-pulse">
                Loading {sheet?.sheetNumber ?? "drawing"}…
              </span>
            </div>
          )}
          {ld.status === "error" && (
            <div
              role="alert"
              className="absolute inset-0 grid place-items-center p-6 text-center text-[14px] font-medium leading-relaxed"
            >
              {ld.err}
            </div>
          )}
          {hover >= 0 && links[hover] && (
            <div className="pointer-events-none absolute bottom-2.5 left-2.5 border border-[var(--ks-graphite-3)] bg-[var(--ks-graphite)] px-2.5 py-1 text-[12px] font-medium">
              Go to{" "}
              {links[hover].detail ? `detail ${links[hover].detail} on ` : ""}
              {links[hover].sheet}
              {links[hover].same ? " (this sheet)" : ""}
            </div>
          )}
        </div>

        {/* click-by-click hint */}
        {draft && POLY.includes(draft.kind) && !pending && (
          <div
            role="status"
            className={cn(
              card,
              "left-1/2 top-3 flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 px-3 py-2 text-[12px] leading-snug"
            )}
          >
            <span>
              {draft.kind === "area"
                ? "Click each corner. Click the first point, double-click or press Enter to close."
                : "Click each item. Double-click or press Enter when done."}{" "}
              Backspace removes the last point.
            </span>
            <button
              type="button"
              onClick={finishPoly}
              className="h-7 shrink-0 rounded-[3px] bg-[var(--ks-solid)] px-2.5 text-[12px] font-semibold text-white"
            >
              Finish ({draft.p.length})
            </button>
          </div>
        )}

        {/* note / measurement / calibration prompt */}
        {pending && (
          <MarkPrompt
            commitPending={commitPending}
            fpu={fpu}
            label={label}
            pending={pending}
            saveM={saveM}
            scaleM={scaleM}
            setLabel={setLabel}
            setPending={setPending}
          />
        )}

        {/* the selected markup */}
        {selM && !pending && (
          <MarkCard
            mark={selM}
            editable={mayEditSel}
            W={W}
            H={H}
            fpu={fpu}
            author={userName(selM.createdBy)}
            onSave={(patch, verb) => void saveFields(selM, patch, verb)}
            onDelete={() => void delMark(selM)}
            onClose={() => setSel(null)}
          />
        )}

        {msg && (
          <div
            role="status"
            className="absolute bottom-4 left-1/2 z-[5] max-w-[90vw] -translate-x-1/2 rounded-[3px] bg-[var(--ks-solid)] px-3.5 py-2 text-[13px] font-medium leading-snug text-white shadow-lg"
          >
            {msg}
          </div>
        )}
      </div>
    </div>
  );
}

export default SheetViewer;
