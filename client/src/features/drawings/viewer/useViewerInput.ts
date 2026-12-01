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
import { useEffect, useRef } from "react";
import { type Link } from "./callouts";
import {
  MARK_TOOLS,
  ONE_PT,
  POLY,
  dist,
  handles,
  markAt,
  markBounds,
  reshape,
  toFrac,
  toPage,
  type Mark,
  type MarkKind,
  type P2,
  type Tool,
} from "./marks";
import type { Pt, ViewerCtx, ViewerPlugin } from "./plugin";
import { type View, type Draft, type Pending, MAX_ZOOM } from "./viewerShared";

export function useViewerInput({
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
}: {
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
  applyView: (k0: number, tx: number, ty: number) => void;
  boxRef: React.RefObject<HTMLDivElement | null>;
  canMark: boolean;
  ctxFor: (p: ViewerPlugin) => ViewerCtx;
  cur: { sheetId: number; rev: number; page: number };
  delMark: (m: Mark) => Promise<void>;
  dimsRef: React.RefObject<{ W: number; H: number; kind: "pdf" | "image" }>;
  draft: Draft | null;
  dragRef: React.RefObject<{
    x: number;
    y: number;
    tx: number;
    ty: number;
    moved: boolean;
    pan: boolean;
  } | null>;
  editPts: React.RefObject<P2[] | null>;
  editRef: React.RefObject<{
    id: number;
    kind: string;
    mode: "move" | "h";
    i: number;
    p0: P2;
    pts: P2[];
  } | null>;
  finishPoly: () => void;
  fit: () => void;
  fitK: () => number;
  fitPending: React.RefObject<boolean>;
  follow: (l: Link<number>) => Promise<void>;
  goBack: () => Promise<void>;
  goFwd: () => Promise<void>;
  H: number;
  hover: number;
  links: Link<number>[];
  marks: {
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
  mayEditSel: boolean;
  modEdit: React.RefObject<{ plugin: ViewerPlugin; handle: unknown } | null>;
  narrow: boolean;
  onClose: () => void;
  P2pt: (p: P2) => Pt;
  pending: Pending | null;
  pinchRef: React.RefObject<{
    d: number;
    k: number;
    tx: number;
    ty: number;
    cx: number;
    cy: number;
  } | null>;
  pluginOfTool: (t: Tool) => ViewerPlugin | null;
  plugins: ViewerPlugin[];
  ptP2: (p: Pt) => P2;
  ptrs: React.RefObject<Map<number, [number, number]>>;
  ready: boolean;
  saveFields: (
    m: Mark,
    patch: Partial<Pick<Mark, "points" | "color" | "note">>,
    verb: string
  ) => Promise<void>;
  sel: number | null;
  selM: {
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
  } | null;
  setCursor: React.Dispatch<React.SetStateAction<P2 | null>>;
  setDraft: React.Dispatch<React.SetStateAction<Draft | null>>;
  setEdit: React.Dispatch<
    React.SetStateAction<{ id: number; pts: P2[] } | null>
  >;
  setHover: React.Dispatch<React.SetStateAction<number>>;
  setLabel: React.Dispatch<React.SetStateAction<string>>;
  setPending: React.Dispatch<React.SetStateAction<Pending | null>>;
  setSel: React.Dispatch<React.SetStateAction<number | null>>;
  setSide: React.Dispatch<React.SetStateAction<string | null>>;
  setTool: React.Dispatch<React.SetStateAction<Tool>>;
  side: string | null;
  spaceRef: React.RefObject<boolean>;
  startPending: (kind: MarkKind | "cal", p: P2[]) => void;
  step: (d: number) => void;
  tool: Tool;
  toPagePt: (e: { clientX: number; clientY: number }) => P2;
  viewRef: React.RefObject<View>;
  W: number;
  zoomAt: (f: number, cx: number, cy: number) => void;
  zoomCenter: (f: number) => void;
}) {
  /* ---------------- pointer ---------------- */

  const linkAt = ([x, y]: P2) =>
    links.findIndex(
      l => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h
    );
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!ready || pending) return;
    if (e.button === 1) e.preventDefault();
    boxRef.current?.setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, [e.clientX, e.clientY]);
    fitPending.current = false;
    if (ptrs.current.size === 2) {
      editRef.current = null;
      modEdit.current = null;
      const [a, b] = [...ptrs.current.values()],
        v = viewRef.current;
      pinchRef.current = {
        d: Math.hypot(a[0] - b[0], a[1] - b[1]),
        k: v.k,
        tx: v.tx,
        ty: v.ty,
        cx: (a[0] + b[0]) / 2,
        cy: (a[1] + b[1]) / 2,
      };
      dragRef.current = null;
      setDraft(null);
      return;
    }
    const pan = tool === "pan" || e.button === 1 || spaceRef.current;
    const v = viewRef.current;
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      tx: v.tx,
      ty: v.ty,
      moved: false,
      pan,
    };
    const plainPan =
      pan && tool === "pan" && !spaceRef.current && e.button !== 1;
    // the selected markup: drag a handle to reshape it, or its body to move it
    if (
      plainPan &&
      selM &&
      mayEditSel &&
      selM.rev === cur.rev &&
      selM.page === cur.page
    ) {
      const p = toPagePt(e),
        pts = toPage(selM.points, W, H),
        tol = 9 / v.k;
      const hi0 = handles(selM.kind, pts).findIndex(
          h => Math.abs(h[0] - p[0]) < tol && Math.abs(h[1] - p[1]) < tol
        ),
        bb = markBounds(selM, W, H);
      if (
        hi0 >= 0 ||
        (p[0] >= bb.x - tol &&
          p[0] <= bb.x + bb.w + tol &&
          p[1] >= bb.y - tol &&
          p[1] <= bb.y + bb.h + tol)
      ) {
        dragRef.current.pan = false;
        editRef.current = {
          id: selM.id,
          kind: selM.kind,
          mode: hi0 >= 0 ? "h" : "move",
          i: hi0,
          p0: p,
          pts,
        };
        return;
      }
    }
    // a plugin's handle under the pointer: the drag goes to it instead of panning
    if (plainPan) {
      const p = P2pt(toPagePt(e));
      for (const pl of plugins) {
        const h = pl.grab?.(ctxFor(pl), p);
        if (h != null) {
          dragRef.current.pan = false;
          modEdit.current = { plugin: pl, handle: h };
          return;
        }
      }
    }
    const pt = pluginOfTool(tool);
    if (pt?.tool) {
      const ctx = ctxFor(pt);
      if (!pt.tool.may(ctx)) return;
      const p = toPagePt(e),
        s = pt.tool.snap ? ptP2(pt.tool.snap(ctx, P2pt(p), null)) : p;
      setDraft({ kind: tool, p: [s, s] });
      return;
    }
    if (!pan && canMark) {
      const p = toPagePt(e);
      if (POLY.includes(tool)) {
        dragRef.current = null;
        const near = (q0: P2) => dist(q0, p) * v.k < 8;
        if (draft && draft.kind === tool) {
          if (tool === "area" && draft.p.length >= 3 && near(draft.p[0]))
            return finishPoly();
          if (near(draft.p[draft.p.length - 1])) return;
          setDraft({ ...draft, p: [...draft.p, p] });
          return;
        }
        setDraft({ kind: tool, p: [p] });
        setCursor(p);
        return;
      }
      setDraft({ kind: tool, p: [p, p] });
    }
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (ptrs.current.has(e.pointerId))
      ptrs.current.set(e.pointerId, [e.clientX, e.clientY]);
    const pin = pinchRef.current;
    if (pin && ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()],
        d = Math.hypot(a[0] - b[0], a[1] - b[1]),
        r0 = boxRef.current!.getBoundingClientRect();
      const kk = Math.max(
          fitK() * 0.5,
          Math.min(MAX_ZOOM, (pin.k * d) / pin.d)
        ),
        f = kk / pin.k,
        cx = (a[0] + b[0]) / 2 - r0.left,
        cy = (a[1] + b[1]) / 2 - r0.top,
        ox = pin.cx - r0.left,
        oy = pin.cy - r0.top;
      applyView(kk, cx - (ox - pin.tx) * f, cy - (oy - pin.ty) * f);
      return;
    }
    const D = dragRef.current;
    if (D && Math.abs(e.clientX - D.x) + Math.abs(e.clientY - D.y) > 3)
      D.moved = true;
    const E = editRef.current;
    if (E && D) {
      if (!D.moved) return;
      const p = toPagePt(e);
      const pts = reshape(
        E.kind,
        E.pts,
        E.mode,
        E.i,
        p[0] - E.p0[0],
        p[1] - E.p0[1]
      );
      editPts.current = pts;
      setEdit({ id: E.id, pts });
      return;
    }
    const M = modEdit.current;
    if (M && D) {
      if (D.moved)
        M.plugin.drag?.(ctxFor(M.plugin), M.handle, P2pt(toPagePt(e)));
      return;
    }
    if (!D) {
      // hover: links under the pointer, and the rubber band of an area being drawn
      if (draft && draft.kind === "area") return setCursor(toPagePt(e));
      if (tool !== "pan" || !ready) return;
      const i = linkAt(toPagePt(e));
      if (i !== hover) setHover(i);
      return;
    }
    if (D.pan) {
      applyView(
        viewRef.current.k,
        D.tx + e.clientX - D.x,
        D.ty + e.clientY - D.y
      );
      return;
    }
    if (!draft) return;
    const p = toPagePt(e);
    if (draft.kind === "pen") {
      setDraft(d => {
        if (!d) return d;
        const last = d.p[d.p.length - 1];
        return dist(p, last) * viewRef.current.k > 2
          ? { ...d, p: [...d.p, p] }
          : d;
      });
      return;
    }
    const pt = pluginOfTool(draft.kind);
    const snapped = pt?.tool?.snap
      ? ptP2(pt.tool.snap(ctxFor(pt), P2pt(p), P2pt(draft.p[0])))
      : p;
    setDraft(d => (d ? { ...d, p: [d.p[0], snapped] } : d));
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size < 2) pinchRef.current = null;
    const D = dragRef.current;
    dragRef.current = null;
    const E = editRef.current;
    if (E) {
      editRef.current = null;
      const pts = editPts.current;
      editPts.current = null;
      setEdit(null);
      const m = allMarks.find(x => x.id === E.id);
      if (pts && m && D?.moved)
        void saveFields(
          m,
          { points: toFrac(pts, W, H) },
          E.mode === "move" ? "moved" : "reshaped"
        );
      return;
    }
    const M = modEdit.current;
    if (M) {
      modEdit.current = null;
      M.plugin.drop?.(
        ctxFor(M.plugin),
        M.handle,
        P2pt(toPagePt(e)),
        !!D?.moved
      );
      return;
    }
    if (!D) return;
    if (D.pan) {
      if (D.moved || tool !== "pan") return;
      const p = toPagePt(e);
      const i = linkAt(p);
      if (i >= 0) return void follow(links[i]);
      // a markup under the click is selected; otherwise a plugin may take it
      const m = markAt(marks, p, W, H, 8 / viewRef.current.k);
      setSel(m ? m.id : null);
      if (!m) plugins.some(pl => pl.click?.(ctxFor(pl), P2pt(p)));
      return;
    }
    const d = draft;
    if (!d) return;
    const a = d.p[0],
      b = d.p[d.p.length - 1],
      tiny = dist(a, b) * viewRef.current.k < 6;
    const pt = pluginOfTool(d.kind);
    if (pt?.tool) {
      setDraft(null);
      if (!tiny) pt.tool.done(ctxFor(pt), P2pt(a), P2pt(b));
      return;
    }
    if (ONE_PT.includes(d.kind)) {
      setDraft(null);
      startPending(d.kind as MarkKind, [b]);
      return;
    }
    if (tiny && d.kind !== "pen") return setDraft(null);
    setDraft(null);
    if (d.kind === "cal") {
      setPending({ kind: "cal", p: [a, b] });
      setLabel("");
      return;
    }
    startPending(d.kind as MarkKind, d.kind === "pen" ? d.p : [a, b]);
  };

  const onDouble = (e: React.MouseEvent<HTMLDivElement>) => {
    if (POLY.includes(tool)) return finishPoly();
    if (tool === "pan") {
      const b = boxRef.current!.getBoundingClientRect();
      zoomAt(2, e.clientX - b.left, e.clientY - b.top);
    }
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
  }, []);

  /* ---------------- keys ---------------- */

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = e => {
    const t = e.target as HTMLElement | null,
      typing =
        !!t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable);
    if (e.key === "Escape") {
      e.preventDefault();
      if (typing && t) {
        if (pending && t.id === "sv-label") return setPending(null);
        return t.blur();
      }
      if (pending) return setPending(null);
      if (draft) return setDraft(null);
      if (sel != null) return setSel(null);
      if (tool !== "pan") return setTool("pan");
      if (narrow && side) return setSide(null);
      return onClose();
    }
    if (typing) return;
    if (e.key === " ") {
      spaceRef.current = true;
      e.preventDefault();
      return;
    }
    const v = viewRef.current,
      stepPx = 60;
    const poly = !!draft && POLY.includes(draft.kind);
    if (poly && e.key === "Enter") {
      e.preventDefault();
      return finishPoly();
    }
    if (poly && e.key === "Backspace") {
      e.preventDefault();
      return setDraft(
        draft.p.length > 1 ? { ...draft, p: draft.p.slice(0, -1) } : null
      );
    }
    if (
      (e.altKey && e.key === "ArrowLeft") ||
      (e.key === "Backspace" && !e.ctrlKey && !e.metaKey)
    ) {
      e.preventDefault();
      return void goBack();
    }
    if (e.altKey && e.key === "ArrowRight") {
      e.preventDefault();
      return void goFwd();
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        document.getElementById("sv-search")?.focus();
      }
      return;
    }
    const keys: Record<string, () => void> = {
      "+": () => zoomCenter(1.25),
      "=": () => zoomCenter(1.25),
      "-": () => zoomCenter(0.8),
      "0": () => fit(),
      ArrowLeft: () => applyView(v.k, v.tx + stepPx, v.ty),
      ArrowRight: () => applyView(v.k, v.tx - stepPx, v.ty),
      ArrowUp: () => applyView(v.k, v.tx, v.ty + stepPx),
      ArrowDown: () => applyView(v.k, v.tx, v.ty - stepPx),
      PageDown: () => step(1),
      PageUp: () => step(-1),
      Delete: () => {
        if (selM) void delMark(selM);
      },
    };
    const tk = MARK_TOOLS.find(
      x => x.key.toLowerCase() === e.key.toLowerCase()
    );
    if (keys[e.key]) {
      e.preventDefault();
      keys[e.key]();
    } else if (tk && (tk.id === "pan" || canMark)) {
      setTool(tk.id);
      setSel(null);
      setDraft(null);
    }
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.key !== " ") return;
      spaceRef.current = false;
      const t = e.target as HTMLElement | null;
      // space pans; it must not also press whatever button has focus
      if (!t || !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) e.preventDefault();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);
  useEffect(() => {
    boxRef.current?.focus();
  }, []);
  return { onDown, onMove, onUp, onDouble };
}
