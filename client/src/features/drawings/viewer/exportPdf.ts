/**
 * "PDF with markups": the sheet's original page (or its preview image on a new page) with the markups drawn in as PDF
 * vector lines and text, plus what plugins add (framing lines), then a page listing the markups. Points map through
 * pdf.js's viewport (convertToPdfPoint), so rotated and cropped pages land right.
 */
import { authFetch } from "@/lib/authFetch";
import type { PDFPageProxy } from "pdfjs-dist";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import { getPdfLib } from "../pdf";
import type { ViewerPlugin } from "./plugin";
import { MARK_STATUS_NAMES } from "@shared/marks";
import {
  KIND_NAMES,
  MEASURES,
  bbox,
  centroid,
  cloudPolyline,
  corners,
  dashOf,
  hexRgb,
  lookOf,
  measureText,
  toPage,
  type Mark,
  type P2,
} from "./marks";
import { ellipsePoints } from "./hit";
import {
  LINE_HEIGHT,
  boxText,
  fontSize,
  leaderOf,
  stampText,
  textBox,
} from "./words";

export type PluginPdf = NonNullable<
  ReturnType<NonNullable<ViewerPlugin["pdf"]>>
>;

export type ExportInput = {
  sheetNumber: string;
  title: string;
  rev: { number: number; url: string | null; previewUrl: string | null };
  page: number;
  pages: number;
  /** page size in page units */
  W: number;
  H: number;
  /** the pdf.js page on screen; null when the viewer shows the preview image */
  pdfPage: PDFPageProxy | null;
  marks: Mark[];
  /** feet per page unit, null without a scale */
  fpu: number | null;
  who: (userId: number | null) => string;
  when: (m: Mark) => string;
  extras: { label: string; out: PluginPdf }[];
  today: string;
};

async function bytesOf(url: string) {
  const res = await authFetch(url);
  if (!res.ok) throw new Error(`Could not load the drawing (${res.status})`);
  return {
    bytes: await res.arrayBuffer(),
    type: res.headers.get("content-type") || "",
  };
}

/** Text Helvetica (WinAnsi) can write. */
const safe = (t: string) =>
  String(t)
    .replace(/[‘’′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

export async function exportMarkupPdf(
  x: ExportInput
): Promise<{ blob: Blob; name: string }> {
  const lib = await getPdfLib();
  const { W, H } = x;
  const out = await lib.PDFDocument.create();
  let pg: PDFPage;
  let map: (px: number, py: number) => number[];
  if (x.rev.url && x.pdfPage) {
    const { bytes } = await bytesOf(x.rev.url);
    const src = await lib.PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    [pg] = await out.copyPages(src, [Math.min(x.page, src.getPageCount()) - 1]);
    out.addPage(pg);
    const vp = x.pdfPage.getViewport({ scale: 1 });
    map = (px, py) => vp.convertToPdfPoint(px, py) as number[];
  } else if (x.rev.previewUrl) {
    const { bytes, type } = await bytesOf(x.rev.previewUrl);
    const img = /png/i.test(type)
      ? await out.embedPng(bytes)
      : await out.embedJpg(bytes);
    const kk = 2592 / Math.max(W, H),
      pw = W * kk,
      ph = H * kk;
    pg = out.addPage([pw, ph]);
    pg.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
    map = (px, py) => [px * kk, ph - py * kk];
  } else throw new Error("No drawing");

  const rot = pg.getRotation().angle || 0;
  const font = await out.embedFont(lib.StandardFonts.Helvetica),
    bold = await out.embedFont(lib.StandardFonts.HelveticaBold);
  const P = (q: P2) => {
    const [a, b] = map(q[0], q[1]);
    return { x: a, y: b };
  };
  const o = P([0, 0]),
    e = P([1, 0]);
  const pu = Math.hypot(e.x - o.x, e.y - o.y); // PDF points per page unit
  const ink = (c: string): RGB => {
    const [R, G, B] = /^#?[0-9a-f]{6}$/i.test(c)
      ? hexRgb(c)
      : hexRgb("#2F9E44");
    return lib.rgb(R / 255, G / 255, B / 255);
  };
  const line = (a: P2, b: P2, col: RGB, t = 2) =>
    pg.drawLine({ start: P(a), end: P(b), thickness: t, color: col });
  type Ink = {
    line?: RGB;
    w?: number;
    dash?: number[];
    fill?: RGB;
    fillOpacity?: number;
    opacity?: number;
  };
  /** Points as one path, stroked and filled as asked. pdf-lib flips an SVG path's y, so it is given flipped. */
  const path = (pts: P2[], close: boolean, i: Ink) => {
    if (pts.length < 2) return;
    const d = pts
      .map(P)
      .map((q, n) => `${n ? "L" : "M"}${q.x.toFixed(2)} ${(-q.y).toFixed(2)}`)
      .join(" ");
    pg.drawSvgPath(d + (close ? " Z" : ""), {
      x: 0,
      y: 0,
      borderColor: i.line,
      borderWidth: i.line ? (i.w ?? 2) : undefined,
      borderDashArray: i.dash,
      borderOpacity: i.opacity,
      color: i.fill,
      opacity: i.fill ? (i.fillOpacity ?? 1) * (i.opacity ?? 1) : undefined,
    });
  };
  const text = (
    t: string,
    at: P2,
    size: number,
    col: RGB,
    f: PDFFont = font,
    opacity?: number
  ) =>
    pg.drawText(safe(t), {
      ...P(at),
      size,
      font: f,
      color: col,
      opacity,
      rotate: lib.degrees(rot),
    });
  const PAPER = lib.rgb(1, 1, 1);
  const U = Math.max(W, H),
    LS = Math.max(10, U * pu * 0.0065),
    TS = Math.max(8, U * pu * 0.005); // label and tag sizes scale with the sheet

  for (const m of x.marks) {
    const pts = toPage(m.points, W, H),
      col = ink(m.color),
      look = lookOf(m.kind, m.color, m.style),
      op = look.opacity,
      a = pts[0],
      b = pts[pts.length - 1],
      bb = bbox(pts),
      fs = fontSize(W, H, look.size);
    // a markup without its own width keeps the 2 pt line these PDFs have always had
    const w = m.style?.w ?? 2;
    const stroke: Ink = {
      line: col,
      w,
      dash: dashOf(look.dash, w),
      opacity: op,
    };
    const shape: Ink = {
      ...stroke,
      fill: look.fill ? ink(look.fill) : undefined,
      fillOpacity: look.fillOpacity,
    };
    const cloud = (q: P2[]) => {
      const c = bbox(q);
      path(cloudPolyline(c.x, c.y, c.w, c.h, W, H), true, shape);
    };
    const head = (tip: P2, from: P2) => {
      const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0]),
        hl = U * 0.006;
      const wing = (d: number): P2 => [
        tip[0] - hl * Math.cos(ang + d),
        tip[1] - hl * Math.sin(ang + d),
      ];
      path([wing(-0.4), tip, wing(0.4)], false, {
        line: col,
        w,
        opacity: op,
      });
    };
    const words = textBox(m.kind, pts);

    if (m.kind === "rect") path(corners(bb), true, shape);
    else if (m.kind === "highlight")
      path(corners(bb), true, { ...shape, line: undefined });
    else if (m.kind === "ellipse") path(ellipsePoints(bb), true, shape);
    else if (m.kind === "cloud") cloud(pts);
    else if (m.kind === "polygon") path(pts, true, shape);
    else if (m.kind === "pen" || m.kind === "line") path(pts, false, stroke);
    else if (m.kind === "arrow") {
      path(pts, false, stroke);
      head(b, pts[pts.length - 2]);
    } else if (m.kind === "length") {
      path(pts, false, stroke);
      for (const [p, from] of [
        [a, pts[1]],
        [b, pts[pts.length - 2]],
      ]) {
        const ang = Math.atan2(p[1] - from[1], p[0] - from[0]),
          nx = (Math.sin(ang) * U * 0.006) / 2,
          ny = (Math.cos(ang) * U * 0.006) / 2;
        line([p[0] + nx, p[1] - ny], [p[0] - nx, p[1] + ny], col, w);
      }
      const n = Math.floor(pts.length / 2);
      text(
        x.fpu ? measureText("length", pts, x.fpu) : "no scale",
        [
          (pts[n - 1][0] + pts[n][0]) / 2,
          (pts[n - 1][1] + pts[n][1]) / 2 - U * 0.003,
        ],
        LS,
        col,
        bold
      );
    } else if (m.kind === "area") {
      path(pts, true, shape);
      text(
        x.fpu ? measureText("area", pts, x.fpu) : "no scale",
        centroid(pts),
        LS,
        col,
        bold
      );
    } else if (m.kind === "count")
      pts.forEach((p, i) => {
        pg.drawCircle({
          ...P(p),
          size: U * pu * 0.004,
          color: col,
          opacity: op,
        });
        text(
          String(i + 1),
          [p[0] + U * 0.005, p[1] - U * 0.002],
          TS,
          col,
          bold
        );
      });
    else if (m.kind === "text")
      (m.note || "")
        .split("\n")
        .forEach((t, i) =>
          text(t, [a[0], a[1] + i * fs * LINE_HEIGHT], fs * pu, col, bold, op)
        );
    else if (m.kind === "note")
      pg.drawCircle({
        ...P(a),
        size: U * pu * 0.005,
        borderColor: col,
        borderWidth: 2,
        color: PAPER,
      });
    else if (m.kind === "stamp") {
      path(corners(bb), true, {
        line: col,
        w: bb.h * 0.045 * pu,
        fill: PAPER,
        fillOpacity: 0.85,
        opacity: op,
      });
      for (const l of stampText(bb, m.note ?? "")) {
        const f = l.bold ? bold : font,
          half = f.widthOfTextAtSize(safe(l.t), l.fs) / 2;
        text(l.t, [l.at[0] - half, l.at[1]], l.fs * pu, col, f, op);
      }
    }
    if (words) {
      if (m.kind === "cloudnote") cloud(pts.slice(0, 2));
      const run = leaderOf(m.kind, pts, W, H);
      path(run, false, stroke);
      if (m.kind === "callout" && run.length > 1) head(a, run[run.length - 2]);
      path(corners(words), true, {
        line: col,
        w,
        opacity: op,
        fill: m.kind === "callout" && shape.fill ? shape.fill : PAPER,
        fillOpacity: m.kind === "callout" && shape.fill ? look.fillOpacity : 1,
      });
      for (const l of boxText(words, m.note ?? "", fs))
        text(l.t, l.at, fs * pu, col, font, op);
    }
    // clear of a cloud's scallops, which stand out past its box
    const up = m.kind.startsWith("cloud") ? U * 0.012 : U * 0.004;
    if (m.label && m.kind !== "text")
      text(m.label, [a[0] + U * 0.002, a[1] - up], TS, col, bold);
  }

  // what plugins draw in: lines, labels, and a list page each
  for (const ex of x.extras) {
    for (const L of ex.out.lines)
      line([L.a.x, L.a.y], [L.b.x, L.b.y], ink(L.color), L.width ?? 1.5);
    for (const L of ex.out.labels)
      text(L.text, [L.at.x, L.at.y], TS, ink(L.color), bold);
  }
  const listPage = (title: string, note: string | null, rows: string[]) => {
    let lp = out.addPage([612, 792]),
      y = 750;
    const put = (t: string, sz: number, f: PDFFont = font) => {
      if (y < 60) {
        lp = out.addPage([612, 792]);
        y = 750;
      }
      lp.drawText(safe(t), { x: 48, y, size: sz, font: f });
      y -= sz + 6;
    };
    put(title, 14, bold);
    if (note) put(note, 9);
    y -= 6;
    for (const r of rows) {
      const words = safe(r).split(" ");
      let ln = "";
      for (const w of words) {
        if ((ln + " " + w).length > 100) {
          put(ln, 10);
          ln = "   " + w;
        } else ln = ln ? ln + " " + w : w;
      }
      if (ln) put(ln, 10);
    }
  };
  for (const ex of x.extras)
    if (ex.out.list?.length)
      listPage(ex.out.listTitle || ex.label, null, ex.out.list);

  // the markup list, on its own page
  if (x.marks.length)
    listPage(
      `Markups - ${x.sheetNumber} Rev ${x.rev.number}${x.pages > 1 ? ` page ${x.page}` : ""}`,
      `${x.title ? x.title + ". " : ""}Exported ${x.today}. Markups are notes on the drawing, not a revision of it.`,
      x.marks.map(m => {
        const pts = toPage(m.points, W, H);
        const meas = MEASURES.includes(m.kind)
            ? ` [${measureText(m.kind, pts, x.fpu)}]`
            : "",
          review =
            m.status === "open"
              ? ""
              : `; ${MARK_STATUS_NAMES[m.status].toLowerCase()} by ${x.who(m.statusBy)}`;
        return `${m.label ?? "-"}  ${KIND_NAMES[m.kind] ?? "Note"}${meas}${m.note ? " - " + m.note.replace(/\s*\n\s*/g, " / ") : ""} (${x.who(m.createdBy)}, ${x.when(m)}${review})`;
      })
    );

  const bytes = await out.save();
  const name = `${x.sheetNumber}-Rev${x.rev.number}-markups.pdf`.replace(
    /[^\w.-]+/g,
    "_"
  );
  return {
    blob: new Blob([bytes as BlobPart], { type: "application/pdf" }),
    name,
  };
}
