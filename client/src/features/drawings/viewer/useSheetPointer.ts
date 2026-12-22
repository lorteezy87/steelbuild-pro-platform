/**
 * The pointer on the sheet: panning, pinching, selecting, moving and reshaping markups, and drawing with every tool.
 * What a finished shape becomes is the caller's business (onDrawn).
 */
import { useEffect, useRef, useState } from "react";
import type { Seg } from "../pdf";
import type { Link } from "./callouts";
import { inBox, markAt, markBounds, marksIn } from "./hit";
import {
  bbox,
  corners,
  dist,
  handles,
  lock45,
  lockSquare,
  reshape,
  toPage,
  toolDef,
  type Mark,
  type MarkKind,
  type P2,
  type Tool,
} from "./marks";
import type { Pt, ViewerCtx, ViewerPlugin } from "./plugin";
import { snapIndex, type Line, type Snap, type SnapIndex } from "./snap";
import type { Draft } from "./types";
import { MAX_ZOOM, type useSheetView } from "./useSheetView";

const P2pt = (p: P2): Pt => ({ x: p[0], y: p[1] });
const ptP2 = (p: Pt): P2 => [p.x, p.y];
/** Kinds made of straight pieces: their corners snap when dragged, and other points snap to them. */
const RUNS = ["line", "arrow", "length", "polygon", "area"];
const CLOSED = ["polygon", "area"];
const near = (a: P2, b: P2, k: number) => dist(a, b) * k < 8;

/** A press in progress. */
type Press = {
  x: number;
  y: number;
  tx: number;
  ty: number;
  moved: boolean;
  pan: boolean;
  /** Shift or Ctrl held: the click adds to the selection */
  add: boolean;
  at: P2;
};
type Dragging = {
  items: { id: number; kind: string; pts: P2[] }[];
  /** the handle dragged, or -1 for the whole selection */
  handle: number;
};

export function useSheetPointer(x: {
  ready: boolean;
  /** changes with the sheet, revision or page shown */
  place: string;
  W: number;
  H: number;
  view: ReturnType<typeof useSheetView>;
  tool: Tool;
  canMark: boolean;
  snapOn: boolean;
  /** words are being typed or a question is open: a press on the sheet only ends that */
  busy: boolean;
  marks: Mark[];
  picked: Mark[];
  mayEdit: (m: Mark) => boolean;
  pick: (ids: number[]) => void;
  links: Link<number>[];
  follow: (l: Link<number>) => void;
  plugins: ViewerPlugin[];
  ctxFor: (p: ViewerPlugin) => ViewerCtx;
  segs: () => Promise<Seg[]>;
  onDrawn: (kind: MarkKind | "cal", pts: P2[], quiet: boolean) => void;
  onMoved: (to: Map<number, P2[]>) => void;
  onEditText: (m: Mark) => void;
  say: (msg: string) => void;
}) {
  const { W, H, view, tool, marks, picked, plugins, links } = x;
  const { boxRef, viewRef, fitPending, applyView, fitK, toPagePt } = view;
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [cursor, setCursor] = useState<P2 | null>(null);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [edit, setEdit] = useState<Map<number, P2[]> | null>(null);
  const [hover, setHover] = useState(-1);
  const [panning, setPanning] = useState(false);

  // moves can arrive before React has drawn the last one, so the truth lives in refs
  const draftRef = useRef<Draft | null>(null);
  const editRef = useRef<Map<number, P2[]> | null>(null);
  const press = useRef<Press | null>(null);
  const dragging = useRef<Dragging | null>(null);
  const plug = useRef<{ plugin: ViewerPlugin; handle: unknown } | null>(null);
  const fingers = useRef(new Map<number, [number, number]>());
  const pinch = useRef<{
    d: number;
    k: number;
    tx: number;
    ty: number;
    cx: number;
    cy: number;
  } | null>(null);
  const space = useRef(false);
  const lastAt = useRef<P2 | null>(null);
  const index = useRef<SnapIndex | null>(null);

  const setDraft = (d: Draft | null) => {
    draftRef.current = d;
    setDraftState(d);
    if (!d) setCursor(null);
  };
  const showEdit = (m: Map<number, P2[]> | null) => {
    editRef.current = m;
    setEdit(m);
  };

  /* ---------------- snapping ---------------- */

  const wantsSnap =
    x.ready &&
    x.snapOn &&
    x.canMark &&
    (!!toolDef(tool)?.snaps ||
      (tool === "select" && picked.some(m => RUNS.includes(m.kind))));
  const segsRef = useRef(x.segs);
  segsRef.current = x.segs;
  useEffect(() => {
    index.current = null;
  }, [x.place, x.ready]);
  // the drawing's lines are read the first time a snapping tool is picked up on this page
  useEffect(() => {
    if (!wantsSnap || index.current) return;
    let off = false;
    void segsRef.current().then(s => {
      if (!off) index.current = snapIndex(s, W, H);
    });
    return () => {
      off = true;
    };
  }, [wantsSnap, x.place, W, H]);

  const markLines = (skip: number[]): Line[] =>
    marks.flatMap(m => {
      if (skip.includes(m.id)) return [];
      const pts = toPage(m.points, W, H);
      const run = RUNS.includes(m.kind)
        ? CLOSED.includes(m.kind)
          ? [...pts, pts[0]]
          : pts
        : m.kind === "rect"
          ? [...corners(bbox(pts)), corners(bbox(pts))[0]]
          : [];
      return run.slice(1).map((p, i): Line => [run[i], p]);
    });

  /** Where a point goes: held to 45 degrees or square with Shift, else onto a nearby line unless Ctrl is held. */
  const settlePoint = (
    p: P2,
    from: P2 | null,
    kind: string,
    e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
    skip: number[] = []
  ): P2 => {
    const runs = RUNS.includes(kind) || kind === "cal";
    if (e.shiftKey && from) {
      setSnap(null);
      return runs || kind === "callout" ? lock45(from, p) : lockSquare(from, p);
    }
    const s =
      runs && x.snapOn && !e.ctrlKey && !e.metaKey
        ? (index.current ?? NO_LINES).near(
            p,
            10 / viewRef.current.k,
            markLines(skip)
          )
        : null;
    setSnap(s);
    return s?.p ?? p;
  };

  /* ---------------- drawing ---------------- */

  /** Ends a shape placed point by point. */
  const finishPath = (quiet = false) => {
    const d = draftRef.current;
    if (!d?.clicks) return;
    const kind = d.kind as MarkKind;
    const need = CLOSED.includes(kind) ? 3 : kind === "count" ? 1 : 2;
    if (d.p.length < need) {
      if (quiet) setDraft(null);
      else
        x.say(
          need === 3
            ? "This shape needs at least three points."
            : "Click another point first."
        );
      return;
    }
    setDraft(null);
    setSnap(null);
    x.onDrawn(kind, d.p, quiet);
  };
  /** Another tool, another sheet or Close: a half-made count or run is kept, a shape that isn't closed yet is dropped. */
  const settle = () => {
    const d = draftRef.current;
    if (d?.clicks && !CLOSED.includes(d.kind)) finishPath(true);
    setDraft(null);
    setSnap(null);
  };
  /** Takes back the last point placed. False when no shape is being drawn. */
  const takeBack = (): boolean => {
    const d = draftRef.current;
    if (!d) return false;
    setDraft(d.clicks && d.p.length > 1 ? { ...d, p: d.p.slice(0, -1) } : null);
    return true;
  };

  const pluginTool = tool.startsWith("plugin:")
    ? (plugins.find(p => "plugin:" + p.id === tool) ?? null)
    : null;

  const startDrawing = (e: React.PointerEvent) => {
    const g = toolDef(tool)?.gesture,
      k = viewRef.current.k,
      raw = toPagePt(e),
      d = draftRef.current;
    if (pluginTool?.tool) {
      const ctx = x.ctxFor(pluginTool);
      if (!pluginTool.tool.may(ctx)) return;
      const s = pluginTool.tool.snap
        ? ptP2(pluginTool.tool.snap(ctx, P2pt(raw), null))
        : raw;
      setDraft({ kind: tool, p: [s, s] });
      return;
    }
    if (tool === "zoom") return setDraft({ kind: tool, p: [raw, raw] });
    if (!x.canMark) return;
    if (g === "free") return setDraft({ kind: tool, p: [raw] });
    if (g === "dots") {
      press.current = null;
      if (d && near(d.p[d.p.length - 1], raw, k)) return;
      return setDraft({ kind: tool, p: [...(d?.p ?? []), raw], clicks: true });
    }
    if (g !== "drag" && g !== "path") return;
    if (!d?.clicks) {
      const p = settlePoint(raw, null, tool, e);
      return setDraft({ kind: tool, p: [p, p] });
    }
    // placing the next point of a shape begun with a click
    press.current = null;
    const last = d.p[d.p.length - 1],
      p = settlePoint(raw, last, tool, e);
    if (near(last, p, k)) return;
    if (g === "drag") {
      setDraft(null);
      setSnap(null);
      return x.onDrawn(tool as MarkKind | "cal", [d.p[0], p], false);
    }
    if (d.p.length >= 3 && near(d.p[0], raw, k) && tool !== "arrow") {
      if (!CLOSED.includes(tool))
        draftRef.current = { ...d, p: [...d.p, d.p[0]] };
      return finishPath();
    }
    setDraft({ ...d, p: [...d.p, p] });
  };

  /** The press with a drawing tool ended. */
  const endDrawing = (P: Press) => {
    const d = draftRef.current;
    if (!d || d.clicks) return;
    const a = d.p[0],
      b = d.p[d.p.length - 1],
      tiny = !P.moved || dist(a, b) * viewRef.current.k < 6;
    if (pluginTool?.tool) {
      setDraft(null);
      if (!tiny) pluginTool.tool.done(x.ctxFor(pluginTool), P2pt(a), P2pt(b));
      return;
    }
    if (d.kind === "zoom") {
      setDraft(null);
      const box = bbox([a, b]);
      if (tiny) {
        const at = boxRef.current!.getBoundingClientRect();
        view.zoomAt(2, P.x - at.left, P.y - at.top);
      } else
        view.zoomTo(
          { ...box, w: Math.max(1, box.w), h: Math.max(1, box.h) },
          1
        );
      return;
    }
    const g = toolDef(d.kind)?.gesture;
    if (g === "free") {
      setDraft(null);
      // a tap leaves a dot
      if (d.p.length < 2) d.p.push([a[0] + 0.5 / viewRef.current.k, a[1]]);
      return x.onDrawn(d.kind as MarkKind, d.p, false);
    }
    if (tiny) {
      setCursor(b);
      return setDraft({ ...d, p: [a], clicks: true });
    }
    if (CLOSED.includes(d.kind)) return setDraft({ ...d, clicks: true });
    setDraft(null);
    setSnap(null);
    x.onDrawn(d.kind as MarkKind | "cal", [a, b], false);
  };

  /* ---------------- selecting ---------------- */

  const linkAt = ([px, py]: P2) =>
    links.findIndex(
      l => px >= l.x && px <= l.x + l.w && py >= l.y && py <= l.y + l.h
    );
  const reach = () => 8 / viewRef.current.k;

  const clickAt = (p: P2, add: boolean) => {
    const drawn = markAt(marks, p, W, H, reach(), false),
      link = linkAt(p);
    if (add) {
      const m = drawn ?? markAt(marks, p, W, H, reach());
      if (!m) return;
      const ids = picked.map(q => q.id);
      return x.pick(
        ids.includes(m.id) ? ids.filter(i => i !== m.id) : [...ids, m.id]
      );
    }
    // a highlight over a callout must not stop it from opening
    if (drawn && !(link >= 0 && drawn.kind === "highlight"))
      return x.pick([drawn.id]);
    if (link >= 0) return x.follow(links[link]);
    const m = markAt(marks, p, W, H, reach());
    x.pick(m ? [m.id] : []);
    if (!m) plugins.some(pl => pl.click?.(x.ctxFor(pl), P2pt(p)));
  };

  /** Starts moving or reshaping what is under the press. False when nothing there can be. */
  const grab = (p: P2): boolean => {
    const tol = reach();
    const drag = (list: Mark[], handle: number) => {
      dragging.current = {
        handle,
        items: list.filter(x.mayEdit).map(m => ({
          id: m.id,
          kind: m.kind,
          pts: toPage(m.points, W, H),
        })),
      };
      return true;
    };
    if (picked.length === 1 && x.mayEdit(picked[0])) {
      const h = handles(picked[0].kind, toPage(picked[0].points, W, H));
      const i = h.findIndex(
        q => Math.abs(q[0] - p[0]) < tol && Math.abs(q[1] - p[1]) < tol
      );
      if (i >= 0) return drag(picked, i);
    }
    const hit = markAt(marks, p, W, H, tol, false);
    if (hit && !picked.some(m => m.id === hit.id)) {
      if (hit.kind === "highlight" && linkAt(p) >= 0) return false;
      x.pick([hit.id]);
      return drag([hit], -1);
    }
    if (hit || picked.some(m => inBox(p, markBounds(m, W, H), tol)))
      return drag(picked, -1);
    return false;
  };

  /* ---------------- events ---------------- */

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!x.ready || x.busy || e.button === 2) return;
    if (e.button === 1) e.preventDefault();
    boxRef.current?.setPointerCapture?.(e.pointerId);
    fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const v = viewRef.current;
    if (fingers.current.size === 2) {
      fitPending.current = false;
      dragging.current = null;
      plug.current = null;
      showEdit(null);
      const [a, b] = [...fingers.current.values()];
      pinch.current = {
        d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1,
        k: v.k,
        tx: v.tx,
        ty: v.ty,
        cx: (a[0] + b[0]) / 2,
        cy: (a[1] + b[1]) / 2,
      };
      press.current = null;
      if (!draftRef.current?.clicks) setDraft(null);
      return;
    }
    const p = toPagePt(e);
    const P: Press = {
      x: e.clientX,
      y: e.clientY,
      tx: v.tx,
      ty: v.ty,
      moved: false,
      pan: tool === "hand" || e.button === 1 || space.current,
      add: e.shiftKey || e.ctrlKey || e.metaKey,
      at: p,
    };
    press.current = P;
    if (P.pan) return setPanning(true);
    if (tool !== "select") return startDrawing(e);
    if (P.add) return;
    if (grab(p)) return;
    for (const pl of plugins) {
      const h = pl.grab?.(x.ctxFor(pl), P2pt(p));
      if (h != null) {
        plug.current = { plugin: pl, handle: h };
        return;
      }
    }
    // empty paper: a mouse draws a selection box; a finger, or someone who can't mark up, pans
    if (e.pointerType === "touch" || !x.canMark) P.pan = true;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (fingers.current.has(e.pointerId))
      fingers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const pin = pinch.current;
    if (pin && fingers.current.size === 2) {
      const [a, b] = [...fingers.current.values()],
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
    if (!x.ready) return;
    const p = toPagePt(e),
      P = press.current,
      d = draftRef.current;
    lastAt.current = p;
    if (!P) {
      // between presses: the next point of a shape, a snap to come, a stamp's preview, or a link
      if (d?.clicks)
        setCursor(
          d.kind === "count"
            ? null
            : settlePoint(p, d.p[d.p.length - 1], d.kind, e)
        );
      else if (toolDef(tool)?.snaps && x.canMark && !x.busy)
        settlePoint(p, null, tool, { ...pickKeys(e), shiftKey: false });
      else if (tool === "stamp") setCursor(p);
      else if (tool === "select" || tool === "hand") {
        const i = linkAt(p);
        if (i !== hover) setHover(i);
      }
      return;
    }
    if (Math.abs(e.clientX - P.x) + Math.abs(e.clientY - P.y) > 3)
      P.moved = true;
    if (P.pan) {
      if (P.moved) fitPending.current = false;
      applyView(
        viewRef.current.k,
        P.tx + e.clientX - P.x,
        P.ty + e.clientY - P.y
      );
      return;
    }
    if (dragging.current) {
      if (P.moved) dragTo(dragging.current, P, p, e);
      return;
    }
    if (plug.current) {
      const { plugin, handle } = plug.current;
      if (P.moved) plugin.drag?.(x.ctxFor(plugin), handle, P2pt(p));
      return;
    }
    if (tool === "select") {
      if (P.moved && (x.canMark || !P.add))
        setDraft({ kind: "select", p: [P.at, p] });
      return;
    }
    if (!d) return;
    if (d.kind === "pen") {
      if (dist(p, d.p[d.p.length - 1]) * viewRef.current.k > 2)
        setDraft({ ...d, p: [...d.p, p] });
      return;
    }
    const to = pluginTool?.tool?.snap
      ? ptP2(pluginTool.tool.snap(x.ctxFor(pluginTool), P2pt(p), P2pt(d.p[0])))
      : d.kind === "zoom"
        ? p
        : settlePoint(p, d.p[0], d.kind, e);
    setDraft({ ...d, p: [d.p[0], to] });
  };

  const dragTo = (
    D: Dragging,
    P: Press,
    p: P2,
    e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }
  ) => {
    let dx = p[0] - P.at[0],
      dy = p[1] - P.at[1];
    const [one] = D.items;
    if (D.handle >= 0 && one && RUNS.includes(one.kind)) {
      const own = one.pts[D.handle],
        beside = one.pts[D.handle - 1] ?? one.pts[D.handle + 1] ?? null;
      const to = settlePoint(p, beside, one.kind, e, [one.id]);
      dx = to[0] - own[0];
      dy = to[1] - own[1];
    } else if (D.handle < 0 && e.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    showEdit(
      new Map(
        D.items.map(m => [
          m.id,
          reshape(
            m.kind,
            m.pts,
            D.handle >= 0 ? "h" : "move",
            D.handle,
            dx,
            dy
          ),
        ])
      )
    );
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId);
    if (fingers.current.size < 2) pinch.current = null;
    const P = press.current,
      D = dragging.current,
      M = plug.current,
      cancelled = e.type === "pointercancel";
    press.current = null;
    dragging.current = null;
    plug.current = null;
    setPanning(false);
    if (!P) return;
    const p = toPagePt(e);
    if (D) {
      const to = editRef.current;
      showEdit(null);
      setSnap(null);
      if (P.moved && to && !cancelled) x.onMoved(to);
      else if (!P.moved) clickAt(p, false);
      return;
    }
    if (M) {
      M.plugin.drop?.(x.ctxFor(M.plugin), M.handle, P2pt(p), P.moved);
      return;
    }
    if (tool === "select" && !P.moved) return clickAt(p, P.add);
    if (P.pan) {
      const link = tool === "hand" && !P.moved ? linkAt(p) : -1;
      if (link >= 0 && !cancelled) x.follow(links[link]);
      return;
    }
    if (tool === "select") {
      const d = draftRef.current;
      setDraft(null);
      if (!d || cancelled) return;
      const ids = marksIn(marks, d.p[0], d.p[1], W, H).map(m => m.id);
      return x.pick(
        P.add ? [...new Set([...picked.map(m => m.id), ...ids])] : ids
      );
    }
    if (cancelled)
      return setDraft(draftRef.current?.clicks ? draftRef.current : null);
    const point = toolDef(tool)?.gesture === "point";
    if (point && x.canMark) x.onDrawn(tool as MarkKind, [p], false);
    else endDrawing(P);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (draftRef.current?.clicks) return finishPath();
    if (tool !== "select" || !x.ready || x.busy) return;
    const p = toPagePt(e),
      m = markAt(marks, p, W, H, reach());
    if (m) {
      if (
        ["text", "note", "callout", "cloudnote"].includes(m.kind) &&
        x.mayEdit(m)
      )
        x.onEditText(m);
      return;
    }
    const b = boxRef.current!.getBoundingClientRect();
    view.zoomAt(2, e.clientX - b.left, e.clientY - b.top);
  };

  /** Right-click: ends a shape being placed (true), or selects what is under it for the menu. */
  const rightClick = (e: React.MouseEvent): boolean => {
    if (draftRef.current?.clicks) {
      finishPath();
      return true;
    }
    const p = toPagePt(e);
    lastAt.current = p;
    const m = markAt(marks, p, W, H, reach());
    if (!picked.some(q => inBox(p, markBounds(q, W, H), reach())))
      x.pick(m ? [m.id] : []);
    return false;
  };

  /** The sheet is changing: nothing half-done may carry over to the next one. */
  const reset = () => {
    setDraft(null);
    setSnap(null);
    showEdit(null);
    setHover(-1);
    press.current = null;
    dragging.current = null;
  };

  const shown: Draft | null =
    draft?.clicks && cursor ? { ...draft, p: [...draft.p, cursor] } : draft;
  return {
    draft,
    shown,
    cursor,
    snap,
    edit,
    hover,
    panning,
    space,
    /** where the pointer last was, for paste */
    lastAt,
    finishPath,
    takeBack,
    settle,
    reset,
    rightClick,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onPointerLeave: () => {
        if (!press.current) {
          setSnap(null);
          setCursor(null);
        }
      },
      onDoubleClick,
    },
  };
}
export type SheetPointer = ReturnType<typeof useSheetPointer>;

const NO_LINES = snapIndex([], 1, 1);
const pickKeys = (e: { ctrlKey: boolean; metaKey: boolean }) => ({
  ctrlKey: e.ctrlKey,
  metaKey: e.metaKey,
});
