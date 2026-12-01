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
import type { SheetIndex } from "./callouts";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { useCallback, useEffect } from "react";
import { MAX_CANVAS_PX, openPdfUrl, type PageText, type Seg } from "../pdf";
import {
  lines,
  locate,
  scales as printedScales,
  sheetLinks,
  textBoxes,
  type Area,
  type Box,
  type Link,
  type PrintedScale,
} from "./callouts";
import { type P2 } from "./marks";
import { viewRev } from "./revs";
import { rememberOnePage } from "./search";
import {
  type View,
  type After,
  type LoadState,
  type Draft,
  type Pending,
  MAX_ZOOM,
  BASE_PX,
  LOADING,
  loadImage,
} from "./viewerShared";

export function useSheetCanvas({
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
}: {
  allSeq: React.RefObject<number>;
  baseRef: React.RefObject<HTMLCanvasElement | null>;
  baseTask: React.RefObject<RenderTask | null>;
  boxesRef: React.RefObject<Box[]>;
  boxRef: React.RefObject<HTMLDivElement | null>;
  bsRef: React.RefObject<number>;
  cmpUrl: React.RefObject<string | null>;
  deadRef: React.RefObject<boolean>;
  dimsRef: React.RefObject<{ W: number; H: number; kind: "pdf" | "image" }>;
  docRef: React.RefObject<PDFDocumentProxy | null>;
  fitPending: React.RefObject<boolean>;
  flashIt: (a: Area) => void;
  flashT: React.RefObject<NodeJS.Timeout | undefined>;
  hiKey: React.RefObject<string>;
  hiRef: React.RefObject<HTMLCanvasElement | null>;
  hiTask: React.RefObject<RenderTask | null>;
  hiView: React.RefObject<{
    k: number;
    tx: number;
    ty: number;
    cw: number;
    ch: number;
  } | null>;
  imageLoadRef: React.RefObject<AbortController | null>;
  indexRef: React.RefObject<SheetIndex<number>>;
  initialRev: number | undefined;
  itemsRef: React.RefObject<unknown[]>;
  msgT: React.RefObject<NodeJS.Timeout | undefined>;
  onOpenSheet: ((sheetId: number) => void) | undefined;
  pageRef: React.RefObject<PDFPageProxy | null>;
  pctRef: React.RefObject<HTMLSpanElement | null>;
  say: (m: string) => void;
  segsC: React.RefObject<{ page: PDFPageProxy; p: Promise<Seg[]> } | null>;
  seqRef: React.RefObject<number>;
  setCmp: React.Dispatch<
    React.SetStateAction<{ rev: number; url: string } | null>
  >;
  setCur: React.Dispatch<
    React.SetStateAction<{ sheetId: number; rev: number; page: number }>
  >;
  setDraft: React.Dispatch<React.SetStateAction<Draft | null>>;
  setEdit: React.Dispatch<
    React.SetStateAction<{ id: number; pts: P2[] } | null>
  >;
  setFlash: React.Dispatch<React.SetStateAction<Area | null>>;
  setHasText: React.Dispatch<React.SetStateAction<boolean>>;
  setHi: React.Dispatch<React.SetStateAction<number>>;
  setHits: React.Dispatch<React.SetStateAction<Area[]>>;
  setHover: React.Dispatch<React.SetStateAction<number>>;
  setK: React.Dispatch<React.SetStateAction<number>>;
  setLd: React.Dispatch<React.SetStateAction<LoadState>>;
  setLinks: React.Dispatch<React.SetStateAction<Link<number>[]>>;
  setMods: React.Dispatch<
    React.SetStateAction<Record<string, Record<string, unknown>>>
  >;
  setPending: React.Dispatch<React.SetStateAction<Pending | null>>;
  setPrinted: React.Dispatch<React.SetStateAction<PrintedScale[]>>;
  setSel: React.Dispatch<React.SetStateAction<number | null>>;
  settleT: React.RefObject<NodeJS.Timeout | undefined>;
  sheetId: number;
  sheetsRef: React.RefObject<
    {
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
      holdRfi: {
        id: number;
        label: string;
        title: string;
        open: boolean;
      } | null;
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
    }[]
  >;
  stageRef: React.RefObject<HTMLDivElement | null>;
  svgRef: React.RefObject<SVGSVGElement | null>;
  textC: React.RefObject<{ page: PDFPageProxy; p: Promise<PageText[]> } | null>;
  viewRef: React.RefObject<View>;
}) {
  /* ---------------- view ---------------- */

  const size = (): [number, number] => {
    const b = boxRef.current;
    return b ? [b.clientWidth, b.clientHeight] : [800, 600];
  };
  const fitK = () => {
    const [cw, ch] = size(),
      { W: w, H: h } = dimsRef.current;
    return w ? Math.min(cw / w, ch / h) * 0.97 : 1;
  };

  /** A sharp render of just the visible area once the view settles, when the whole-page image would be blurry. */
  const sharpen = useCallback(async () => {
    const P = pageRef.current,
      c = hiRef.current;
    if (!P || !c || dimsRef.current.kind !== "pdf") return;
    const { k: kk, tx, ty } = viewRef.current;
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    if (kk * dpr <= bsRef.current * 1.05) {
      hiKey.current = "";
      c.style.display = "none";
      return;
    }
    const [cw, ch] = size();
    if (cw * ch * dpr * dpr > MAX_CANVAS_PX)
      dpr = Math.sqrt(MAX_CANVAS_PX / (cw * ch));
    const key = [kk, tx, ty, cw, ch].join(",");
    if (key === hiKey.current) return;
    try {
      hiTask.current?.cancel();
    } catch {
      /* ignore */
    }
    const off = document.createElement("canvas");
    off.width = Math.round(cw * dpr);
    off.height = Math.round(ch * dpr);
    const g = off.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, off.width, off.height);
    try {
      const task = P.render({
        canvasContext: g,
        viewport: P.getViewport({
          scale: kk * dpr,
          offsetX: tx * dpr,
          offsetY: ty * dpr,
        }),
      });
      hiTask.current = task;
      await task.promise;
    } catch {
      return;
    }
    const now = viewRef.current;
    if (
      [now.k, now.tx, now.ty, ...size()].join(",") !== key ||
      pageRef.current !== P
    )
      return;
    c.width = off.width;
    c.height = off.height;
    c.getContext("2d")!.drawImage(off, 0, 0);
    off.width = 0;
    hiKey.current = key;
    hiView.current = { k: kk, tx, ty, cw, ch };
    c.style.transform = "";
    c.style.display = cmpUrl.current ? "none" : "block";
  }, []);

  const applyView = useCallback(
    (k0: number, tx: number, ty: number) => {
      const kk = Math.max(fitK() * 0.5, Math.min(MAX_ZOOM, k0));
      viewRef.current = { k: kk, tx, ty };
      const t = `translate(${tx}px,${ty}px) scale(${kk})`;
      if (stageRef.current) stageRef.current.style.transform = t;
      if (svgRef.current) svgRef.current.style.transform = t;
      const [cw, ch] = size(),
        hv = hiView.current,
        hc = hiRef.current;
      if (hc) {
        const slide =
          !!hiKey.current &&
          !!hv &&
          hv.k === kk &&
          hv.cw === cw &&
          hv.ch === ch &&
          !cmpUrl.current;
        hc.style.display = slide ? "block" : "none";
        if (slide)
          hc.style.transform = `translate(${tx - hv.tx}px,${ty - hv.ty}px)`;
      }
      if (pctRef.current)
        pctRef.current.textContent = Math.round((kk / fitK()) * 100) + "%";
      clearTimeout(settleT.current);
      settleT.current = setTimeout(() => {
        setK(kk);
        void sharpen();
      }, 140);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sharpen]
  );
  const fit = useCallback(() => {
    const [cw, ch] = size(),
      { W: w, H: h } = dimsRef.current;
    if (!w) return;
    const kk = fitK();
    applyView(kk, (cw - w * kk) / 2, (ch - h * kk) / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyView]);
  const zoomAt = (f: number, cx: number, cy: number) => {
    fitPending.current = false;
    const { k: k0, tx, ty } = viewRef.current,
      k2 = Math.max(fitK() * 0.5, Math.min(MAX_ZOOM, k0 * f)),
      rr = k2 / k0;
    applyView(k2, cx - (cx - tx) * rr, cy - (cy - ty) * rr);
  };
  const zoomTo = useCallback(
    (a: Area, room = 1.4) => {
      fitPending.current = false;
      const [cw, ch] = size();
      const kk = Math.min(
        MAX_ZOOM,
        Math.max(fitK(), Math.min(cw / (a.w * room), ch / (a.h * room)))
      );
      applyView(
        kk,
        cw / 2 - (a.x + a.w / 2) * kk,
        ch / 2 - (a.y + a.h / 2) * kk
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyView]
  );
  const zoomCenter = (f: number) => {
    const [cw, ch] = size();
    zoomAt(f, cw / 2, ch / 2);
  };
  const toPagePt = (e: { clientX: number; clientY: number }): P2 => {
    const b = boxRef.current!.getBoundingClientRect(),
      { k: kk, tx, ty } = viewRef.current;
    return [(e.clientX - b.left - tx) / kk, (e.clientY - b.top - ty) / kk];
  };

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
      setSel(null);
      setDraft(null);
      setPending(null);
      setEdit(null);
      setFlash(null);
      setHover(-1);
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
        if (after.sel != null) setSel(after.sel);
      });
      return true;
    },

    [say, fit, applyView, zoomTo, flashIt, goDetail, onOpenSheet]
  );

  // first open, and tidy-up on close
  useEffect(() => {
    deadRef.current = false;
    void open({ sheetId, rev: initialRev });
    return () => {
      deadRef.current = true;
      seqRef.current++;
      allSeq.current++;
      clearTimeout(settleT.current);
      clearTimeout(msgT.current);
      clearTimeout(flashT.current);
      release();
      if (cmpUrl.current) URL.revokeObjectURL(cmpUrl.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return {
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
  };
}
