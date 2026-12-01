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
import { authFetch } from "@/lib/authFetch";
import { errMsg, fmtDateTime } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import type { PDFPageProxy } from "pdfjs-dist";
import { toast } from "sonner";
import { feet, parseFeet, type Area } from "./callouts";
import { buildOverlay } from "./compare";
import { exportMarkupPdf } from "./exportPdf";
import {
  KIND_NAMES,
  bbox,
  dist,
  fpuOf,
  mayChange,
  measureText,
  toFrac,
  toPage,
  type Mark,
  type MarkKind,
  type P2,
  type Tool,
} from "./marks";
import type { ViewerCtx, ViewerPlugin } from "./plugin";
import { viewRev } from "./revs";
import {
  type View,
  type Place,
  type After,
  type LoadState,
  type Draft,
  type Pending,
} from "./viewerShared";

export function useMarkActions({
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
}: {
  applyView: (k0: number, tx: number, ty: number) => void;
  canEdit: boolean;
  canMark: boolean;
  cmpUrl: React.RefObject<string | null>;
  color: string;
  ctxFor: (p: ViewerPlugin) => ViewerCtx;
  cur: { sheetId: number; rev: number; page: number };
  deadRef: React.RefObject<boolean>;
  dimsRef: React.RefObject<{ W: number; H: number; kind: "pdf" | "image" }>;
  draft: Draft | null;
  dropCmp: () => void;
  exporting: boolean;
  fpu: ReturnType<typeof fpuOf>;
  H: number;
  here: () => Place;
  hiRef: React.RefObject<HTMLCanvasElement | null>;
  label: string;
  ld: LoadState;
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
  me: number;
  open: (
    to: { sheetId: number; rev?: number | null; page?: number },
    after?: After
  ) => Promise<boolean>;
  pageRef: React.RefObject<PDFPageProxy | null>;
  pending: Pending | null;
  plugins: ViewerPlugin[];
  pushBack: (from: Place) => void;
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
  refreshMarks: (sid: number) => Promise<void>;
  removeM: ReturnType<typeof trpc.drawings.removeMark.useMutation>;
  saveM: ReturnType<typeof trpc.drawings.saveMark.useMutation>;
  say: (m: string) => void;
  scaleM: ReturnType<typeof trpc.drawings.setScale.useMutation>;
  seqRef: React.RefObject<number>;
  setCmp: React.Dispatch<
    React.SetStateAction<{ rev: number; url: string } | null>
  >;
  setCmpBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setCursor: React.Dispatch<React.SetStateAction<P2 | null>>;
  setDraft: React.Dispatch<React.SetStateAction<Draft | null>>;
  setExporting: React.Dispatch<React.SetStateAction<boolean>>;
  setLabel: React.Dispatch<React.SetStateAction<string>>;
  setPending: React.Dispatch<React.SetStateAction<Pending | null>>;
  setSel: React.Dispatch<React.SetStateAction<number | null>>;
  setTool: React.Dispatch<React.SetStateAction<Tool>>;
  sharpen: () => Promise<void>;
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
  today: string;
  userName: (id: number | null | undefined) => string;
  utils: ReturnType<typeof trpc.useUtils>;
  viewRef: React.RefObject<View>;
  W: number;
  zoomTo: (a: Area, room?: number) => void;
}) {
  /* ---------------- markups ---------------- */

  const setMarkData = (sid: number, fn: (ms: Mark[]) => Mark[]) =>
    utils.drawings.marks.setData({ sheetId: sid }, old =>
      old ? { ...old, marks: fn(old.marks) } : old
    );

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
      await refreshMarks(cur.sheetId);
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
      await refreshMarks(cur.sheetId);
      say("Scale cleared.");
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const startPending = (kind: MarkKind | "cal", p: P2[]) => {
    setPending({ kind, p });
    setLabel(
      kind === "length" || kind === "area" || kind === "count"
        ? kind === "count" || fpu
          ? measureText(kind, p, fpu)
          : ""
        : ""
    );
  };
  const finishPoly = () => {
    const d = draft;
    if (!d || (d.kind !== "area" && d.kind !== "count")) return;
    if (d.kind === "area" && d.p.length < 3)
      return say("An area needs at least three points.");
    setDraft(null);
    setCursor(null);
    startPending(d.kind, d.p);
  };

  const commitPending = async () => {
    const P = pending;
    if (!P || !sheet) return;
    const text = label.trim();
    if (P.kind === "cal") {
      const ft = parseFeet(text);
      if (!(ft > 0)) return say(`Enter the real length, e.g. 20' or 12'-6".`);
      const d = dist(P.p[0], P.p[1]);
      if (!(d > 0)) return;
      setPending(null);
      setTool("pan");
      return saveScale(ft / d, "calibrated " + feet(ft));
    }
    if ((P.kind === "text" || P.kind === "note") && !text)
      return say(
        P.kind === "text"
          ? "Type the text for this markup."
          : "Type the note for this pin."
      );
    const sid = cur.sheetId;
    try {
      const res = await saveM.mutateAsync({
        sheetId: sid,
        rev: cur.rev,
        page: cur.page,
        kind: P.kind,
        points: toFrac(P.p, W, H),
        color,
        note: text || null,
      });
      setPending(null);
      setLabel("");
      await refreshMarks(sid);
      setSel(res.id);
      say(
        `${res.label ? res.label + " " : ""}${KIND_NAMES[P.kind]} added to Rev ${cur.rev}.`
      );
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const saveFields = async (
    m: Mark,
    patch: Partial<Pick<Mark, "points" | "color" | "note">>,
    verb: string
  ) => {
    const next = { ...m, ...patch };
    setMarkData(m.sheetId, ms => ms.map(x => (x.id === m.id ? next : x)));
    try {
      await saveM.mutateAsync({
        id: m.id,
        sheetId: m.sheetId,
        rev: m.rev,
        page: m.page,
        kind: m.kind as MarkKind,
        points: next.points,
        color: next.color,
        note: next.note,
      });
      say(`${m.label ?? KIND_NAMES[m.kind] ?? "Markup"} ${verb}.`);
    } catch (e) {
      toast.error(errMsg(e));
    }
    void refreshMarks(m.sheetId);
  };

  const delMark = async (m: Mark) => {
    if (!mayChange(m, me, canMark, canEdit)) return;
    setSel(null);
    setMarkData(m.sheetId, ms => ms.filter(x => x.id !== m.id));
    try {
      const res = await removeM.mutateAsync({ id: m.id });
      const old = res.mark;
      const name = `${old.label ?? KIND_NAMES[old.kind] ?? "Markup"}`;
      toast(`${name} removed.`, {
        action: {
          label: "Undo",
          onClick: () => {
            saveM
              .mutateAsync({
                sheetId: old.sheetId,
                rev: old.rev,
                page: old.page,
                kind: old.kind as MarkKind,
                points: old.points,
                color: old.color,
                note: old.note,
              })
              .then(() => refreshMarks(old.sheetId))
              .then(() => toast.success(`${name} restored.`))
              .catch(e => toast.error(errMsg(e)));
          },
        },
      });
    } catch (e) {
      toast.error(errMsg(e));
    }
    void refreshMarks(m.sheetId);
  };

  const pickMark = (m: Mark) => {
    if (!sheet) return;
    if (m.rev !== cur.rev || m.page !== cur.page) {
      if (!viewRev(sheet, m.rev))
        return say(`Rev ${m.rev} has no drawing to show this markup on.`);
      const from = here();
      void open(
        { sheetId: sheet.id, rev: m.rev, page: m.page },
        { box: markBox(m), sel: m.id }
      ).then(ok => ok && pushBack(from));
      return;
    }
    setSel(m.id);
    zoomTo(markBox(m), 3);
  };
  const markBox = (m: Mark): Area => {
    const b = bbox(
      toPage(m.points, dimsRef.current.W || 1, dimsRef.current.H || 1)
    );
    const pad = Math.max(dimsRef.current.W, dimsRef.current.H) * 0.01;
    return { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad };
  };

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
  return {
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
  };
}
