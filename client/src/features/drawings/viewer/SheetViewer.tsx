/**
 * Sheet viewer (ported from SteelBuild app/viewer.jsx): a full-screen drawing viewer for every sheet in the job's
 * register. Renders the revision's PDF sharp at any zoom (a whole-page image plus, once the view settles, a sharp
 * render of just the visible area), falls back to the stored preview image, links callouts to the sheets and details
 * they reference (callouts.ts), searches the sheet's text and every sheet's, keeps markups and measurements (useMarkups,
 * useMarkEditing, useSheetPointer), overlays another revision, exports "PDF with markups", and hosts plugin tabs (plugin.ts).
 *
 * The view transform (k = screen px per page unit, tx/ty = page origin on screen) lives in a ref and is written
 * straight to the DOM, so panning never re-renders anything; the zoom level is committed to state once it settles
 * (stroke widths and tags follow it).
 */
import { authFetch } from "@/lib/authFetch";
import { cn } from "@/lib/utils";
import { errMsg, fmtDate, fmtDateTime } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import type { Register } from "../model";
import {
  LOW_MEM,
  MAX_CANVAS_PX,
  PDFGEO,
  openPdfUrl,
  pageSegs,
  type PageText,
  type Seg,
} from "../pdf";
import {
  feet,
  lines,
  locate,
  parseFeet,
  scales as printedScales,
  searchLines,
  sheetLinks,
  textBoxes,
  type Area,
  type Box,
  type Link,
  type PrintedScale,
} from "./callouts";
import { buildOverlay } from "./compare";
import { exportMarkupPdf } from "./exportPdf";
import {
  dist,
  fpuOf,
  type Mark,
  type MarkKind,
  type P2,
  type Tool,
} from "./marks";
import { markBounds } from "./hit";
import { MarkMenu } from "./MarkMenu";
import type { PageScale } from "./markTable";
import { MarkupTable } from "./MarkupTable";
import {
  LinksPanel,
  MarksPanel,
  SEARCH_IDLE,
  SearchAllPanel,
  SheetsPanel,
  type SearchAll,
} from "./Panels";
import type { ViewerCtx, ViewerPlugin } from "./plugin";
import { loadImage } from "./loadImage";
import { ViewerOverlay } from "./Overlay";
import { PropertiesPanel, markTitle } from "./PropertiesPanel";
import { KnownLengthForm, ScaleDialog } from "./ScaleDialog";
import { stampBox, stampNote } from "./stamps";
import { StatusStrip } from "./StatusStrip";
import { TextEditor } from "./TextEditor";
import { ToolRail } from "./ToolRail";
import { toolDef } from "./tools";
import { ViewerBanner, ViewerTopBar } from "./TopBar";
import type { After, Draft, LoadState, Place } from "./types";
import { useMarkEditing } from "./useMarkEditing";
import { useMarkups } from "./useMarkups";
import { useSheetPointer } from "./useSheetPointer";
import { useSheetView } from "./useSheetView";
import { useToolStyles } from "./useToolStyles";
import { useViewerKeys } from "./useViewerKeys";
import { ViewerPalette, type PaletteAction } from "./ViewerPalette";
import { card } from "./chrome";
import { sheetIndex, sortSheets, viewRev } from "./revs";
import {
  SEARCH_RESULT_CAP,
  hitsIn,
  pdfLines,
  rememberOnePage,
  type SearchHit,
} from "./search";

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

const BASE_PX = Math.min(LOW_MEM ? 6e6 : 12e6, MAX_CANVAS_PX * 0.75);
const NARROW = 1024;
const isTouch = () =>
  typeof window !== "undefined" &&
  (window.innerWidth < 768 || window.matchMedia("(pointer: coarse)").matches);
const LOADING: LoadState = {
  status: "loading",
  kind: "pdf",
  W: 0,
  H: 0,
  pages: 1,
  note: "",
  err: "",
};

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
  /** fingers rather than a mouse: small corner targets are left out */
  const [touch, setTouch] = useState(isTouch);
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
  // ---------- markups ----------
  const [tool, setTool] = useState<Tool>("select");
  const [keepOn, setKeepOn] = useState(false);
  const [snapOn, setSnapOn] = useState(true);
  /** the line drawn along a known dimension, waiting for its real length */
  const [known, setKnown] = useState<P2[] | null>(null);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [propsOpen, setPropsOpen] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= NARROW
  );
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
  const baseRef = useRef<HTMLCanvasElement>(null);
  const dimsRef = useRef({ W: 0, H: 0, kind: "pdf" as "pdf" | "image" });
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const imageLoadRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<unknown[]>([]);
  const boxesRef = useRef<Box[]>([]);
  const baseTask = useRef<RenderTask | null>(null);
  const seqRef = useRef(0);
  const allSeq = useRef(0);
  const deadRef = useRef(false);
  const msgT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flashT = useRef<ReturnType<typeof setTimeout>>(undefined);
  const segsC = useRef<{ page: PDFPageProxy; p: Promise<Seg[]> } | null>(null);
  const textC = useRef<{ page: PDFPageProxy; p: Promise<PageText[]> } | null>(
    null
  );
  const cmpUrl = useRef<string | null>(null);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  /** saves or drops what is half drawn or half typed on the sheet being left */
  const leaveRef = useRef<() => void>(() => {});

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

  const M = useMarkups({ at: cur, say });
  const { canMark, all: allMarks, picked } = M;
  const pickedIds = useMemo(() => new Set(picked.map(m => m.id)), [picked]);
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
    M.scales?.find(s => s.rev === cur.rev && s.page === cur.page) ?? null;
  const fpu = fpuOf(scaleRow, W);
  const { styleFor, setStyleFor } = useToolStyles();
  const editing = useMarkEditing({
    marks: M,
    W,
    H,
    styleFor,
    myName: userName(M.me),
    today,
    say,
  });
  const { typing } = editing;
  const scaleM = trpc.drawings.setScale.useMutation();

  /* ---------------- view ---------------- */

  const view = useSheetView({ pageRef, dimsRef, cmpUrl });
  const {
    k,
    boxRef,
    stageRef,
    svgRef,
    layerRef,
    hiRef,
    pctRef,
    viewRef,
    bsRef,
    hiTask,
    hiKey,
    hiView,
    fitPending,
    settleT,
    sharpen,
    applyView,
    fit,
    zoomAt,
    zoomTo,
    zoomCenter,
  } = view;
  const focusSheet = () => boxRef.current?.focus({ preventScroll: true });

  /* ---------------- loading ---------------- */

  const release = () => {
    imageLoadRef.current?.abort();
    imageLoadRef.current = null;
    try {
      baseTask.current?.cancel();
      hiTask.current?.cancel();
    } catch {
      /* ignore */
    }
    if (docRef.current) void docRef.current.destroy();
    docRef.current = null;
    pageRef.current = null;
    boxesRef.current = [];
    itemsRef.current = [];
    segsC.current = null;
    textC.current = null;
    hiKey.current = "";
    hiView.current = null;
    if (hiRef.current) hiRef.current.style.display = "none";
  };
  const dropCmp = () => {
    if (cmpUrl.current) URL.revokeObjectURL(cmpUrl.current);
    cmpUrl.current = null;
    setCmp(null);
  };

  const goDetail = useCallback(
    (detail: string, sheetNumber: string) => {
      const at = locate(boxesRef.current, detail, sheetNumber);
      if (at) {
        zoomTo(at, 3);
        flashIt(at);
        if (!at.sure)
          say(
            `Detail ${detail}: best match on ${sheetNumber}. Check it's the right one.`
          );
      } else
        say(
          `Detail ${detail} not found on ${sheetNumber}. Showing the whole sheet.`
        );
    },
    [zoomTo, flashIt, say]
  );

  const { pick } = M;
  /** Open a sheet (its default revision unless rev is given) and, once drawn, zoom per `after`. */
  const open = useCallback(
    async (
      to: { sheetId: number; rev?: number | null; page?: number },
      after: After = {}
    ): Promise<boolean> => {
      const x = sheetsRef.current.find(s => s.id === to.sheetId);
      let rv = x ? viewRev(x, to.rev) : null;
      if (x && !rv && to.rev != null && (rv = viewRev(x)))
        say(`Rev ${to.rev} has no drawing attached. Showing Rev ${rv.number}.`);
      if (!x || !rv) {
        const why = x
          ? `${x.sheetNumber} has no drawing attached yet.`
          : "That sheet is no longer in the register.";
        // nothing on screen yet (the first open): say it where the drawing would be
        if (!dimsRef.current.W)
          setLd({ ...LOADING, status: "error", err: why });
        else say(why);
        return false;
      }
      leaveRef.current();
      const seq = ++seqRef.current;
      const stale = () => seq !== seqRef.current || deadRef.current;
      release();
      dropCmp();
      fitPending.current = true;
      setCur({ sheetId: x.id, rev: rv.number, page: to.page ?? 1 });
      setLd(LOADING);
      setLinks([]);
      setPrinted([]);
      setHasText(false);
      setHits([]);
      setHi(-1);
      pick([]);
      setKnown(null);
      setFlash(null);
      setMods(m =>
        Object.fromEntries(
          Object.entries(m).map(([id, s]) => [id, { ...s, sel: null }])
        )
      );
      let kind: "pdf" | "image" | null = null,
        w = 0,
        h = 0,
        pages = 1,
        pg = 1,
        note = "",
        boxes: Box[] = [];
      const c = baseRef.current;
      if (!c) return false;
      const g = c.getContext("2d")!;
      try {
        if (rv.url) {
          try {
            const doc = await openPdfUrl(rv.url);
            if (stale()) {
              void doc.destroy();
              return false;
            }
            docRef.current = doc;
            pages = doc.numPages;
            pg = Math.max(1, Math.min(to.page ?? 1, pages));
            const P = await doc.getPage(pg);
            if (stale()) return false;
            pageRef.current = P;
            const vp = P.getViewport({ scale: 1 });
            w = vp.width;
            h = vp.height;
            try {
              itemsRef.current = (await P.getTextContent()).items;
              boxes = textBoxes(itemsRef.current, vp);
            } catch {
              /* no text */
            }
            if (stale()) return false;
            const bs = Math.min(4, Math.sqrt(BASE_PX / (w * h)));
            bsRef.current = bs;
            c.width = Math.round(w * bs);
            c.height = Math.round(h * bs);
            g.fillStyle = "#fff";
            g.fillRect(0, 0, c.width, c.height);
            try {
              const task = P.render({
                canvasContext: g,
                viewport: P.getViewport({ scale: bs }),
              });
              baseTask.current = task;
              await task.promise;
            } catch {
              if (stale()) return false;
            }
            kind = "pdf";
          } catch (e) {
            if (stale()) return false;
            release();
            if (!rv.previewUrl) throw e;
            note =
              "The PDF couldn't be opened, so this is the stored preview: no links, text search or printed scales.";
          }
        }
        if (!kind) {
          const controller = new AbortController();
          imageLoadRef.current = controller;
          let im: HTMLImageElement;
          try {
            im = await loadImage(rv.previewUrl!, controller.signal);
          } finally {
            if (imageLoadRef.current === controller)
              imageLoadRef.current = null;
          }
          if (stale()) return false;
          w = im.naturalWidth;
          h = im.naturalHeight;
          const s = Math.min(1, Math.sqrt(MAX_CANVAS_PX / (w * h)));
          bsRef.current = s;
          c.width = Math.round(w * s);
          c.height = Math.round(h * s);
          g.fillStyle = "#fff";
          g.fillRect(0, 0, c.width, c.height);
          g.drawImage(im, 0, 0, c.width, c.height);
          kind = "image";
          if (!note)
            note =
              "Preview image only: no PDF is stored for this revision, so callout links, text search and printed scales aren't available. Attach the PDF to get them.";
        }
      } catch {
        if (!stale())
          setLd({
            ...LOADING,
            status: "error",
            err: "This drawing couldn't be loaded. Close the viewer and open it again. If it still won't load, the file may have been removed.",
          });
        return false;
      }
      if (stale()) return false;
      boxesRef.current = boxes;
      dimsRef.current = { W: w, H: h, kind };
      setLinks(sheetLinks(boxes, indexRef.current, x.sheetNumber));
      setPrinted(boxes.length ? printedScales(boxes) : []);
      setHasText(boxes.length > 0);
      if (kind === "pdf" && pages === 1 && boxes.length && rv.url)
        rememberOnePage(rv.url, lines(boxes));
      setCur({ sheetId: x.id, rev: rv.number, page: pg });
      setLd({ status: "ready", kind, W: w, H: h, pages, note, err: "" });
      onOpenSheet?.(x.id);
      requestAnimationFrame(() => {
        if (stale()) return;
        if (after.view) {
          fitPending.current = false;
          applyView(after.view.k, after.view.tx, after.view.ty);
          return;
        }
        fit();
        if (after.detail) goDetail(after.detail, x.sheetNumber);
        else if (after.box) {
          zoomTo(after.box, 2.2);
          flashIt(after.box);
        } else if (after.focus) {
          const f = after.focus;
          zoomTo(
            {
              x: f.x - f.h * 6,
              y: f.y - f.h * 4,
              w: f.w + f.h * 12,
              h: f.h * 9,
            },
            1.1
          );
          flashIt(f);
        }
        if (after.sel) pick(after.sel);
      });
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bsRef and fitPending are refs from useSheetView that never change; release only touches refs and is read as it is when a sheet opens
    [say, fit, applyView, zoomTo, flashIt, goDetail, onOpenSheet, pick]
  );

  // first open, and tidy-up on close
  useEffect(() => {
    deadRef.current = false;
    void open({ sheetId, rev: initialRev });
    return () => {
      leaveRef.current();
      deadRef.current = true;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM node: the cleanup must bump the current value to cancel work in flight
      seqRef.current++;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM node: the cleanup must bump the current value to cancel work in flight
      allSeq.current++;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a timer id, not a DOM node: the cleanup must clear the timer that is pending at that moment
      clearTimeout(settleT.current);
      clearTimeout(msgT.current);
      clearTimeout(flashT.current);
      release();
      if (cmpUrl.current) URL.revokeObjectURL(cmpUrl.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    const onResize = () => {
      setNarrow(window.innerWidth < NARROW);
      setTouch(isTouch());
    };
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [fit, applyView, boxRef, fitPending, viewRef]);

  /* ---------------- navigation ---------------- */

  const here = (): Place => ({ ...cur, view: { ...viewRef.current } });
  const pushBack = (from: Place) => {
    setBack(b => [...b, from].slice(-50));
    setFwd([]);
  };
  const follow = async (l: Link<number>) => {
    if (l.same || l.sid === cur.sheetId) {
      if (!l.detail || !sheet) return;
      pushBack(here());
      goDetail(l.detail, sheet.sheetNumber);
      return;
    }
    const from = here();
    if (await open({ sheetId: l.sid }, { detail: l.detail || undefined }))
      pushBack(from);
  };
  const goTo = (to: Place) => {
    if (
      to.sheetId === cur.sheetId &&
      to.rev === cur.rev &&
      to.page === cur.page
    ) {
      applyView(to.view.k, to.view.tx, to.view.ty);
      return Promise.resolve(true);
    }
    return open(to, { view: to.view });
  };
  const goBack = async () => {
    if (!back.length) return;
    const to = back[back.length - 1],
      from = here();
    setBack(back.slice(0, -1));
    if (await goTo(to)) setFwd(f => [...f, from]);
  };
  const goFwd = async () => {
    if (!fwd.length) return;
    const to = fwd[fwd.length - 1],
      from = here();
    setFwd(fwd.slice(0, -1));
    if (await goTo(to)) setBack(b => [...b, from]);
  };
  const openOther = async (sid: number, rv?: number, after: After = {}) => {
    const from = here();
    if (await open({ sheetId: sid, rev: rv }, after)) pushBack(from);
  };
  const step = (d: number) => {
    const L = jobSheets.filter(s => viewRev(s)),
      i = L.findIndex(s => s.id === cur.sheetId),
      n = L[i + d];
    if (n) void openOther(n.id);
  };
  const goPage = (p: number) =>
    void open({ sheetId: cur.sheetId, rev: cur.rev, page: p });

  /* ---------------- search ---------------- */

  const showHit = (i: number, hs = hits) => {
    const h = hs[i];
    if (!h) return;
    setHi(i);
    zoomTo(
      { x: h.x - h.h * 6, y: h.y - h.h * 4, w: h.w + h.h * 12, h: h.h * 9 },
      1.1
    );
  };
  const lastQ = useRef("");
  const searchHere = () => {
    if (hits.length && q === lastQ.current)
      return showHit((hi + 1) % hits.length);
    lastQ.current = q;
    if (!q.trim()) {
      setHits([]);
      setHi(-1);
      return;
    }
    const hs = searchLines(lines(boxesRef.current), q).map(h => h.area);
    setHits(hs);
    setHi(hs.length ? 0 : -1);
    if (hs.length) showHit(0, hs);
    else say(`No matches for "${q.trim()}" on this sheet.`);
  };
  const searchAll = async () => {
    const want = all.q.trim();
    if (!want) return;
    const seq = ++allSeq.current;
    const stopped = () => seq !== allSeq.current;
    const list = jobSheets.map(s => ({ s, r: viewRev(s) })).filter(o => o.r);
    const withPdf = list.filter(o => o.r!.url);
    const res: SearchHit[] = [];
    setAll({
      q: all.q,
      running: true,
      done: 0,
      total: withPdf.length,
      res: [],
      skipped: list.length - withPdf.length,
      failed: 0,
      ran: true,
    });
    for (const o of withPdf) {
      if (stopped()) return;
      const pages = await pdfLines(o.r!.url!, stopped);
      if (stopped()) return;
      if (pages)
        res.push(
          ...hitsIn(
            pages,
            want,
            { sheetId: o.s.id, sheet: o.s.sheetNumber, rev: o.r!.number },
            SEARCH_RESULT_CAP - res.length
          )
        );
      setAll(a => ({
        ...a,
        done: a.done + 1,
        failed: a.failed + (pages ? 0 : 1),
        res: res.slice(),
      }));
    }
    if (!stopped()) setAll(a => ({ ...a, running: false }));
  };
  const openHit = async (h: SearchHit) => {
    const a = h.area;
    if (h.sheetId === cur.sheetId && h.rev === cur.rev && h.page === cur.page) {
      zoomTo(
        { x: a.x - a.h * 6, y: a.y - a.h * 4, w: a.w + a.h * 12, h: a.h * 9 },
        1.1
      );
      flashIt(a);
      return;
    }
    const from = here();
    if (
      await open({ sheetId: h.sheetId, rev: h.rev, page: h.page }, { focus: a })
    )
      pushBack(from);
  };

  /* ---------------- plugins ---------------- */

  const segsOf = (): Promise<Seg[]> => {
    const P = pageRef.current;
    if (!P || dimsRef.current.kind !== "pdf") return Promise.resolve([]);
    if (segsC.current?.page === P) return segsC.current.p;
    const p = pageSegs(P).catch(() => [] as Seg[]);
    segsC.current = { page: P, p };
    return p;
  };
  const textOf = (): Promise<PageText[]> => {
    const P = pageRef.current;
    if (!P || dimsRef.current.kind !== "pdf") return Promise.resolve([]);
    if (textC.current?.page === P) return textC.current.p;
    const vt = P.getViewport({ scale: 1 }).transform;
    const p = (
      itemsRef.current.length
        ? Promise.resolve(itemsRef.current)
        : P.getTextContent().then(t => t.items as unknown[])
    )
      .then(items => PDFGEO.text(items, vt))
      .catch(() => [] as PageText[]);
    textC.current = { page: P, p };
    return p;
  };
  const ctxFor = (p: ViewerPlugin): ViewerCtx => ({
    projectId,
    sheetId: cur.sheetId,
    sheetNumber: sheet?.sheetNumber ?? "",
    rev: cur.rev,
    page: cur.page,
    w: ready ? W : 0,
    h: ready ? H : 0,
    pdfPage: ready && ld.kind === "pdf" ? pageRef.current : null,
    segs: segsOf,
    text: textOf,
    scale: k,
    state: mods[p.id] ?? {},
    setState: patch =>
      setMods(m => ({ ...m, [p.id]: { ...(m[p.id] ?? {}), ...patch } })),
    zoomTo: b => zoomTo(b),
    say,
  });
  const activePlugin = side ? (plugins.find(p => p.id === side) ?? null) : null;

  /* ---------------- markups ---------------- */

  const saveScale = async (feetPerUnit: number, lab: string) => {
    if (!W) return;
    try {
      await scaleM.mutateAsync({
        sheetId: cur.sheetId,
        rev: cur.rev,
        page: cur.page,
        feetPerWidth: feetPerUnit * W,
        label: lab.slice(0, 60),
      });
      await utils.drawings.marks.invalidate({ sheetId: cur.sheetId });
      say(`Scale set: ${lab}. Measurements on Rev ${cur.rev} use it.`);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const clearScale = async () => {
    try {
      await scaleM.mutateAsync({
        sheetId: cur.sheetId,
        rev: cur.rev,
        page: cur.page,
        feetPerWidth: null,
      });
      await utils.drawings.marks.invalidate({ sheetId: cur.sheetId });
      say("Scale cleared.");
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const setKnownLength = (text: string) => {
    const ft = parseFeet(text.trim());
    if (!(ft > 0)) return say(`Enter the real length, e.g. 20' or 12'-6".`);
    const d = known ? dist(known[0], known[1]) : 0;
    setKnown(null);
    setTool("select");
    if (d > 0) void saveScale(ft / d, "calibrated " + feet(ft));
  };

  /** A tool has finished a shape. `quiet`: because the person moved on, so what they are doing now isn't disturbed. */
  const drawn = (kind: MarkKind | "cal", pts: P2[], quiet: boolean) => {
    if (kind === "cal") return setKnown(pts);
    const ids = editing.drawn(kind, pts);
    if (!ids || quiet) return;
    if ((kind === "length" || kind === "area") && !fpu)
      say("Set the page's scale to read this measurement.");
    if (keepOn || toolDef(kind)?.stays) return;
    setTool("select");
    pick(ids);
  };
  const typed = (text: string) => {
    const id = editing.typed(text);
    if (keepOn && typing?.id == null) return;
    setTool("select");
    if (id != null) pick([id]);
  };

  const pickMark = (m: Mark) => {
    if (!sheet) return;
    if (m.rev !== cur.rev || m.page !== cur.page) {
      if (!viewRev(sheet, m.rev))
        return say(`Rev ${m.rev} has no drawing to show this markup on.`);
      const from = here();
      void open(
        { sheetId: sheet.id, rev: m.rev, page: m.page },
        { box: markBox(m), sel: [m.id] }
      ).then(ok => ok && pushBack(from));
      return;
    }
    pick([m.id]);
    zoomTo(markBox(m), 3);
  };
  const markBox = (m: Mark): Area => {
    const { W: w, H: h } = dimsRef.current,
      b = markBounds(m, w || 1, h || 1),
      pad = Math.max(w, h) * 0.01;
    return { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  };
  /** The table's row: on this page just select it (it may be one of several), elsewhere go to it. */
  const pickRow = (m: Mark, add: boolean) => {
    if (!marks.some(x => x.id === m.id)) return pickMark(m);
    if (!add) return pickMark(m);
    const ids = [...pickedIds];
    pick(pickedIds.has(m.id) ? ids.filter(i => i !== m.id) : [...ids, m.id]);
  };
  const scaleOf = useCallback(
    (m: Mark): PageScale | null =>
      ready && m.rev === cur.rev && m.page === cur.page ? { W, H, fpu } : null,
    [ready, cur.rev, cur.page, W, H, fpu]
  );

  /* ---------------- export and overlay ---------------- */

  const downloadOriginal = async () => {
    if (!r?.url) return;
    try {
      const response = await authFetch(r.url);
      if (!response.ok)
        throw new Error(`Could not load the drawing (${response.status})`);
      const blob = await response.blob();
      if (deadRef.current) return;
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = r.fileName || `${sheet?.sheetNumber ?? "drawing"}.pdf`;
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const exportPdf = async () => {
    if (!sheet || !r || exporting || !ready) return;
    setExporting(true);
    try {
      const extras = plugins.flatMap(p => {
        const out = p.pdf?.(ctxFor(p));
        return out ? [{ label: p.label, out }] : [];
      });
      const { blob, name } = await exportMarkupPdf({
        sheetNumber: sheet.sheetNumber,
        title: sheet.title,
        rev: r,
        page: cur.page,
        pages: ld.pages,
        W,
        H,
        pdfPage: ld.kind === "pdf" ? pageRef.current : null,
        marks: marks.filter(m => m.rev === cur.rev),
        fpu,
        who: id => userName(id),
        when: m => fmtDateTime(m.updatedAt ?? m.createdAt),
        extras,
        today,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const n = marks.filter(m => m.rev === cur.rev).length;
      say(
        `PDF downloaded with ${n} markup${n === 1 ? "" : "s"}${extras.length ? " and " + extras.map(e => e.label.toLowerCase()).join(", ") : ""}.`
      );
    } catch {
      say("The PDF couldn't be made: the drawing file didn't load.");
    }
    setExporting(false);
  };

  const overlay = async (n: number | null) => {
    dropCmp();
    if (n == null || !sheet || !r) return;
    const old = viewRev(sheet, n);
    if (!old) return;
    const seq = seqRef.current;
    const gone = () => deadRef.current || seq !== seqRef.current;
    setCmpBusy(true);
    try {
      const blob = await buildOverlay(old, r, cur.page, gone);
      if (!blob || gone()) return;
      const url = URL.createObjectURL(blob);
      cmpUrl.current = url;
      if (hiRef.current) hiRef.current.style.display = "none";
      setCmp({ rev: n, url });
    } catch {
      if (!gone())
        say("The overlay couldn't be made: one of the drawings didn't load.");
    } finally {
      if (!deadRef.current) setCmpBusy(false);
    }
  };
  const closeOverlay = () => {
    dropCmp();
    void sharpen();
    const v = viewRef.current;
    applyView(v.k, v.tx, v.ty);
  };

  /* ---------------- pointer ---------------- */

  const pointer = useSheetPointer({
    ready,
    place: `${cur.sheetId}:${cur.rev}:${cur.page}`,
    W,
    H,
    view,
    tool,
    canMark,
    snapOn,
    busy: !!typing || !!known,
    marks,
    picked: picked.filter(m => marks.includes(m)),
    mayEdit: M.mayEdit,
    pick,
    links,
    follow: l => void follow(l),
    plugins,
    ctxFor,
    segs: segsOf,
    onDrawn: drawn,
    onMoved: editing.moved,
    onEditText: editing.editText,
    say,
  });
  const { hover } = pointer;
  leaveRef.current = () => {
    pointer.settle();
    pointer.reset();
  };
  const pickTool = (t: Tool) => {
    pointer.settle();
    setKnown(null);
    setTool(t);
    if (t !== "select" && t !== "hand" && t !== "zoom") pick([]);
  };

  // wheel (non-passive so the page doesn't scroll)
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = e => {
    if (!dimsRef.current.W) return;
    e.preventDefault();
    const b = boxRef.current!.getBoundingClientRect(),
      v = viewRef.current;
    fitPending.current = false;
    if (e.shiftKey) return applyView(v.k, v.tx - e.deltaY, v.ty);
    zoomAt(
      Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)),
      e.clientX - b.left,
      e.clientY - b.top
    );
  };
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, [boxRef]);

  /* ---------------- keys ---------------- */

  const selectAll = () => {
    pickTool("select");
    pick(marks.map(m => m.id));
  };
  const pasteAt = (at: P2 | null) => {
    if (!canMark || !ready) return;
    pickTool("select");
    editing.paste(at ?? [W / 2, H / 2]);
  };
  const editable = picked.filter(m => M.mayEdit(m) && marks.includes(m));
  useViewerKeys({
    escape: () => {
      if (known) return setKnown(null);
      if (pointer.takeBack()) return;
      if (tool !== "select") return setTool("select");
      if (picked.length) return pick([]);
      if (narrow && side) return setSide(null);
      onClose();
    },
    enter: () => {
      if (pointer.draft?.clicks) {
        pointer.finishPath();
        return true;
      }
      const [m] = editable;
      if (
        editable.length !== 1 ||
        !["text", "note", "callout", "cloudnote"].includes(m.kind)
      )
        return false;
      editing.editText(m);
      return true;
    },
    takeBack: pointer.takeBack,
    space: pointer.space,
    canMark,
    pickTool,
    palette: () => setPaletteOpen(o => !o),
    table: () => setTableOpen(o => !o),
    undo: M.undo,
    redo: M.redo,
    copy: editing.copy,
    cut: () => editable.length && editing.cut(),
    paste: () => pasteAt(pointer.lastAt.current),
    duplicate: () => canMark && editing.duplicate(),
    selectAll,
    exportPdf: () => void exportPdf(),
    remove: () => {
      if (!picked.length || !canMark) return false;
      M.remove(picked);
      return true;
    },
    nudge: (dx, dy) => {
      if (!editable.length || tool !== "select") return false;
      const d = Math.max(W, H) / 2000;
      editing.slide(editable, dx * d, dy * d, "nudge");
      return true;
    },
    pan: (dx, dy) => {
      const v = viewRef.current;
      fitPending.current = false;
      applyView(v.k, v.tx + dx, v.ty + dy);
    },
    zoom: zoomCenter,
    fit,
    step,
    goBack: () => void goBack(),
    goFwd: () => void goFwd(),
  });
  useEffect(() => {
    boxRef.current?.focus();
  }, [boxRef]);

  /* ---------------- render ---------------- */

  /** on a narrow screen the side panel covers the drawing: it closes once something in it was picked */
  const sideDone = () => {
    if (narrow) setSide(null);
  };
  const v0 = viewRef.current;
  const stageT = `translate(${v0.tx}px,${v0.ty}px) scale(${v0.k})`;
  const sw = 1.6 / k;
  const shownDraft = pointer.shown;
  /** the shape being drawn in its tool's style, or the stamp that a click would place */
  const draft:
    | (Draft & { color: string; style: Mark["style"]; note?: string })
    | null = shownDraft
    ? { ...shownDraft, ...styleFor(shownDraft.kind) }
    : tool === "stamp" && pointer.cursor && canMark
      ? {
          kind: "stamp",
          p: stampBox(pointer.cursor, W, H),
          color: editing.stamp.color,
          style: { opacity: 0.6 },
          note: stampNote(
            editing.stamp,
            userName(M.me),
            fmtDate(today, { year: true })
          ),
        }
      : known
        ? { kind: "cal", p: known, ...styleFor("cal") }
        : null;
  const edit =
    pointer.edit &&
    new Map([...pointer.edit].map(([id, p]) => [M.idOf(id), p]));
  const path = pointer.draft?.clicks ? pointer.draft : null;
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
  const actions: PaletteAction[] = [
    { label: "Fit sheet", key: "0", run: fit },
    {
      label: tableOpen ? "Hide markup table" : "Show markup table",
      key: "Ctrl+Shift+L",
      run: () => setTableOpen(o => !o),
    },
    {
      label: propsOpen ? "Hide properties" : "Show properties",
      run: () => setPropsOpen(o => !o),
    },
    ...(canMark
      ? [
          { label: "Set page scale", run: () => setScaleOpen(true) },
          {
            label: snapOn ? "Turn snapping off" : "Turn snapping on",
            run: () => setSnapOn(o => !o),
          },
          { label: "Select all markups", key: "Ctrl+A", run: selectAll },
        ]
      : []),
    {
      label: "Download PDF with markups",
      key: "Ctrl+E",
      run: () => void exportPdf(),
    },
    ...tabs.map(t => ({
      label: `Open ${t.label} panel`,
      run: () => setSide(t.id),
    })),
  ];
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
      className="ks-viewer fixed inset-0 z-[45] flex flex-col bg-[var(--ks-graphite)] text-[var(--ks-solid-ink)]"
    >
      {/* top bar */}
      <ViewerTopBar
        goBack={goBack}
        canBack={!!back.length}
        goFwd={goFwd}
        canFwd={!!fwd.length}
        side={side}
        setSide={setSide}
        narrow={narrow}
        toolsOpen={toolsOpen}
        setToolsOpen={setToolsOpen}
        pickTool={pickTool}
        sheet={sheet}
        r={r}
        warn={warn}
        ld={ld}
        cur={cur}
        ready={ready}
        revsWithDrawing={revsWithDrawing}
        openOther={openOther}
        searchHere={searchHere}
        hasText={hasText}
        q={q}
        setQ={setQ}
        hits={hits}
        hi={hi}
        cmp={cmp}
        cmpBusy={cmpBusy}
        closeOverlay={closeOverlay}
        overlay={overlay}
        exportPdf={exportPdf}
        exporting={exporting}
        downloadOriginal={downloadOriginal}
        onClose={onClose}
      />

      {/* banner */}
      {ready && (warn || ld.note || cmp) && (
        <ViewerBanner
          warn={warn}
          r={r}
          bare={bare}
          stale={stale}
          current={current}
          openOther={openOther}
          cur={cur}
          cmp={cmp}
          closeOverlay={closeOverlay}
          note={ld.note}
        />
      )}

      <div className="relative flex min-h-0 flex-1">
        {(!narrow || toolsOpen) && (
          <ToolRail
            touch={touch}
            tool={tool}
            canMark={canMark}
            onPick={pickTool}
            onScale={() => setScaleOpen(true)}
            focusSheet={focusSheet}
            undo={M.undo}
            redo={M.redo}
            canUndo={M.canUndo}
            canRedo={M.canRedo}
          />
        )}

        {/* side panel */}
        {side && (
          <aside
            aria-label="Viewer panel"
            className={cn(
              "z-[4] flex w-[300px] max-w-[85vw] flex-none flex-col border-r border-[var(--ks-rule)] bg-[var(--ks-paper)] text-[var(--ks-ink)]",
              narrow &&
                "absolute inset-y-0 left-0 z-[6] shadow-[0_6px_24px_rgba(0,0,0,0.35)]"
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
                      pickTool("select");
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
              {activePlugin && pluginTool && (
                <div className="border-b border-[var(--ks-rule)] p-2">
                  <button
                    type="button"
                    aria-pressed={tool === "plugin:" + activePlugin.id}
                    disabled={!pluginToolOn}
                    onClick={() => {
                      pickTool(`plugin:${activePlugin.id}`);
                      sideDone();
                    }}
                    className={cn(
                      "h-8 w-full rounded-[3px] border text-[12px] font-semibold disabled:opacity-40",
                      tool === "plugin:" + activePlugin.id
                        ? "border-[var(--ks-accent)] bg-[var(--ks-accent-soft)]"
                        : "border-[var(--ks-rule)] hover:bg-[var(--ks-gray-soft)]"
                    )}
                  >
                    {pluginTool.label}
                  </button>
                </div>
              )}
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
                  picked={pickedIds}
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
        )}

        {/* drawing */}
        <MarkMenu
          disabled={!ready || !!typing || !!known}
          onRightClick={pointer.rightClick}
          marks={M}
          editing={editing}
          pasteHere={() => pasteAt(pointer.lastAt.current)}
          selectAll={selectAll}
          fit={fit}
          openPalette={() => setPaletteOpen(true)}
          focusSheet={focusSheet}
        >
          <div
            ref={boxRef}
            tabIndex={0}
            aria-label="Drawing. Hold Space and drag to pan, wheel or + and - to zoom, arrow keys to move."
            {...pointer.handlers}
            className="relative min-w-0 flex-1 touch-none overflow-hidden bg-[var(--ks-graphite-3)] outline-none"
            style={{
              cursor: pointer.panning
                ? "grabbing"
                : hover >= 0
                  ? "pointer"
                  : tool === "select"
                    ? "default"
                    : tool === "hand"
                      ? "grab"
                      : tool === "text"
                        ? "text"
                        : "crosshair",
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
            <svg
              ref={svgRef}
              aria-hidden="true"
              width={W || 1}
              height={H || 1}
              viewBox={`0 0 ${W || 1} ${H || 1}`}
              className="pointer-events-none absolute left-0 top-0 origin-top-left overflow-visible"
              style={{
                transform: stageT,
                visibility: ready ? "visible" : "hidden",
              }}
            >
              {ready && (
                <ViewerOverlay
                  links={links}
                  hover={hover}
                  k={k}
                  hits={hits}
                  hi={hi}
                  plugins={plugins}
                  ctxFor={ctxFor}
                  marks={marks}
                  W={W}
                  H={H}
                  fpu={fpu}
                  picked={picked.filter(m => marks.includes(m))}
                  edit={edit}
                  typing={
                    typing && {
                      ...typing,
                      id: typing.id == null ? null : M.idOf(typing.id),
                    }
                  }
                  rev={cur.rev}
                  handleMark={
                    tool === "select" &&
                    !typing &&
                    picked.length === 1 &&
                    editable.length === 1
                      ? picked[0]
                      : null
                  }
                  draft={draft}
                  snap={pointer.snap}
                  flash={flash}
                  sw={sw}
                />
              )}
            </svg>
            <div
              ref={layerRef}
              className="pointer-events-none absolute left-0 top-0 origin-top-left"
              style={{ width: W || 1, height: H || 1, transform: stageT }}
            >
              {ready && typing && (
                <TextEditor
                  key={typing.id ?? "new"}
                  typing={typing}
                  W={W}
                  H={H}
                  onDone={typed}
                />
              )}
            </div>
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
            {path && (
              <div
                role="status"
                className={cn(
                  card,
                  "left-1/2 top-3 flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 px-3 py-2 text-[12px] leading-snug"
                )}
              >
                <span>{pathHint(path)}</span>
                {toolDef(path.kind)?.gesture !== "drag" && (
                  <button
                    type="button"
                    onPointerDown={e => e.stopPropagation()}
                    onPointerUp={e => e.stopPropagation()}
                    onClick={() => pointer.finishPath()}
                    className="h-7 shrink-0 rounded-[3px] bg-[var(--ks-solid)] px-2.5 text-[12px] font-semibold text-white"
                  >
                    Finish (<span className="num">{path.p.length}</span>)
                  </button>
                )}
              </div>
            )}
          </div>
        </MarkMenu>

        {propsOpen && (
          <PropertiesPanel
            tool={tool}
            marks={M}
            editing={editing}
            styleFor={styleFor}
            setStyleFor={(kind, st) => setStyleFor(kind as MarkKind, st)}
            keepOn={keepOn}
            setKeepOn={setKeepOn}
            W={W}
            H={H}
            fpu={fpu}
            userName={userName}
            narrow={narrow}
            onClose={() => setPropsOpen(false)}
          />
        )}
        {narrow && !propsOpen && picked.length > 0 && !typing && (
          <div
            className={cn(
              card,
              "bottom-3 left-1/2 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 whitespace-nowrap px-3 py-1.5 text-[12px] font-semibold"
            )}
          >
            <span className="num truncate">{markTitle(picked)}</span>
            <button
              type="button"
              className="h-8 underline"
              onClick={() => setPropsOpen(true)}
            >
              Properties
            </button>
            {editable.length > 0 && (
              <button
                type="button"
                className="h-8 text-[var(--ks-red-strong)] underline"
                onClick={() => M.remove(picked)}
              >
                Delete
              </button>
            )}
          </div>
        )}

        {tool === "cal" && !known && !path && (
          <div
            role="status"
            className={cn(
              card,
              "left-1/2 top-3 flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 px-3 py-2 text-[12px] leading-snug"
            )}
          >
            Draw along a dimension you know, then type its length.
            <button
              type="button"
              onClick={() => pickTool("select")}
              className="h-7 shrink-0 rounded-[3px] border border-[var(--ks-rule)] px-2.5 text-[12px] font-medium"
            >
              Cancel
            </button>
          </div>
        )}
        {known && (
          <KnownLengthForm
            saving={scaleM.isPending}
            onSet={setKnownLength}
            onCancel={() => setKnown(null)}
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

      {tableOpen && (
        <MarkupTable
          marks={allMarks}
          pickedIds={pickedIds}
          sheetNumber={sheet?.sheetNumber ?? "sheet"}
          scaleOf={scaleOf}
          userName={userName}
          canMark={canMark}
          onPick={pickRow}
          onStatus={(m, st) => editing.review([m], st)}
          onClose={() => setTableOpen(false)}
        />
      )}
      <StatusStrip
        ready={ready}
        canMark={canMark}
        scaleLabel={fpu ? (scaleRow?.label ?? "set") : null}
        onScale={() => setScaleOpen(true)}
        snapOn={snapOn}
        setSnapOn={setSnapOn}
        otherRevs={otherRevs}
        setOtherRevs={on => {
          setOtherRevs(on);
          pick([]);
        }}
        tableOpen={tableOpen}
        setTableOpen={setTableOpen}
        markCount={allMarks.length}
        propsOpen={propsOpen}
        setPropsOpen={setPropsOpen}
        saving={M.saving}
        place={`${jobSheets.findIndex(x => x.id === cur.sheetId) + 1} / ${jobSheets.length}`}
        step={step}
        page={cur.page}
        pages={ld.pages}
        goPage={goPage}
        zoomCenter={zoomCenter}
        pctRef={pctRef}
        fit={fit}
      />

      <ScaleDialog
        open={scaleOpen}
        onOpenChange={setScaleOpen}
        printed={printed}
        paper={ld.kind === "pdf"}
        fpu={fpu}
        label={fpu ? (scaleRow?.label ?? null) : null}
        onSet={(f, label) => void saveScale(f, label)}
        onCalibrate={() => {
          pickTool("cal");
        }}
        onClear={() => void clearScale()}
      />
      <ViewerPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        canMark={canMark}
        onTool={pickTool}
        actions={actions}
        sheets={jobSheets.filter(x => viewRev(x))}
        onSheet={id => void openOther(id)}
      />
    </div>
  );
}

/** What to do next while a shape is placed click by click. */
function pathHint(d: Draft): string {
  if (toolDef(d.kind)?.gesture === "drag") return "Click the other end.";
  if (d.kind === "count")
    return "Click each item. Press Enter or right-click when done. Backspace removes the last one.";
  return d.kind === "area" || d.kind === "polygon"
    ? "Click each corner. Click the first point or press Enter to close. Backspace removes the last point."
    : "Click each point. Press Enter, double-click or right-click to finish. Backspace removes the last point.";
}

export default SheetViewer;
