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
import type { PDFPageProxy } from "pdfjs-dist";
import { useRef } from "react";
import { PDFGEO, pageSegs, type PageText, type Seg } from "../pdf";
import { lines, searchLines, type Area, type Box, type Link } from "./callouts";
import { type P2, type Tool } from "./marks";
import { type SearchAll } from "./Panels";
import type { Pt, ViewerCtx, ViewerPlugin } from "./plugin";
import { viewRev } from "./revs";
import { SEARCH_RESULT_CAP, hitsIn, pdfLines, type SearchHit } from "./search";
import {
  type View,
  type Place,
  type After,
  type LoadState,
} from "./viewerShared";

export function useViewerNavigation({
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
}: {
  all: SearchAll;
  allSeq: React.RefObject<number>;
  applyView: (k0: number, tx: number, ty: number) => void;
  back: Place[];
  boxesRef: React.RefObject<Box[]>;
  cur: { sheetId: number; rev: number; page: number };
  dimsRef: React.RefObject<{ W: number; H: number; kind: "pdf" | "image" }>;
  flashIt: (a: Area) => void;
  fwd: Place[];
  goDetail: (detail: string, sheetNumber: string) => void;
  H: number;
  hi: number;
  hits: Area[];
  itemsRef: React.RefObject<unknown[]>;
  jobSheets: {
    revs: {
      url: string | null;
      previewUrl: string | null;
      number: number;
      sheetId: number;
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
  k: number;
  ld: LoadState;
  mods: Record<string, Record<string, unknown>>;
  open: (
    to: { sheetId: number; rev?: number | null; page?: number },
    after?: After
  ) => Promise<boolean>;
  pageRef: React.RefObject<PDFPageProxy | null>;
  plugins: ViewerPlugin[];
  projectId: number;
  q: string;
  ready: boolean;
  say: (m: string) => void;
  segsC: React.RefObject<{ page: PDFPageProxy; p: Promise<Seg[]> } | null>;
  setAll: React.Dispatch<React.SetStateAction<SearchAll>>;
  setBack: React.Dispatch<React.SetStateAction<Place[]>>;
  setFwd: React.Dispatch<React.SetStateAction<Place[]>>;
  setHi: React.Dispatch<React.SetStateAction<number>>;
  setHits: React.Dispatch<React.SetStateAction<Area[]>>;
  setMods: React.Dispatch<
    React.SetStateAction<Record<string, Record<string, unknown>>>
  >;
  sheet: {
    revs: {
      url: string | null;
      previewUrl: string | null;
      number: number;
      sheetId: number;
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
  textC: React.RefObject<{ page: PDFPageProxy; p: Promise<PageText[]> } | null>;
  viewRef: React.RefObject<View>;
  W: number;
  zoomTo: (a: Area, room?: number) => void;
}) {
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
  const pluginOfTool = (t: Tool) =>
    t.startsWith("plugin:")
      ? (plugins.find(p => "plugin:" + p.id === t) ?? null)
      : null;
  const activePlugin = side ? (plugins.find(p => p.id === side) ?? null) : null;
  const P2pt = (p: P2): Pt => ({ x: p[0], y: p[1] });
  const ptP2 = (p: Pt): P2 => [p.x, p.y];
  return {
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
  };
}
