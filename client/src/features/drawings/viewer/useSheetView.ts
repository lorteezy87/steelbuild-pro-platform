import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import { useCallback, useRef, useState } from "react";
import { MAX_CANVAS_PX } from "../pdf";
import { type Area } from "./callouts";
import { type P2 } from "./marks";
import type { View } from "./types";

type Ref<T> = { current: T };
export const MAX_ZOOM = 40;

/**
 * The viewer's view transform: k = screen px per page unit, tx/ty = page origin on screen. It lives in a
 * ref and is written straight to the DOM, so panning re-renders nothing; the zoom level is committed to
 * state once it settles. Also draws the sharp layer for the visible area when the whole-page image would blur.
 */
export function useSheetView({
  pageRef,
  dimsRef,
  cmpUrl,
}: {
  pageRef: Ref<PDFPageProxy | null>;
  dimsRef: Ref<{ W: number; H: number; kind: "pdf" | "image" }>;
  /** The overlay image's URL while another revision is overlaid. */
  cmpUrl: Ref<string | null>;
}) {
  const [k, setK] = useState(1);
  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  /** HTML laid over the drawing in page units (typing on the sheet) */
  const layerRef = useRef<HTMLDivElement>(null);
  const hiRef = useRef<HTMLCanvasElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const viewRef = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const bsRef = useRef(1);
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
  const fitPending = useRef(true);
  const settleT = useRef<ReturnType<typeof setTimeout>>(undefined);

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
  }, [pageRef, dimsRef, cmpUrl]);

  const applyView = useCallback(
    (k0: number, tx: number, ty: number) => {
      const kk = Math.max(fitK() * 0.5, Math.min(MAX_ZOOM, k0));
      viewRef.current = { k: kk, tx, ty };
      const t = `translate(${tx}px,${ty}px) scale(${kk})`;
      if (stageRef.current) stageRef.current.style.transform = t;
      if (svgRef.current) svgRef.current.style.transform = t;
      if (layerRef.current) layerRef.current.style.transform = t;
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
    // stays fitted when a panel opens or the window changes size, until the person zooms or pans
    fitPending.current = true;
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

  return {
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
    size,
    fitK,
    sharpen,
    applyView,
    fit,
    zoomAt,
    zoomTo,
    zoomCenter,
    toPagePt,
  };
}
