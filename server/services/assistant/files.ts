/**
 * Reading stored files for the assistant: the text of a drawing sheet or a job document.
 *
 * Text only. A PDF with a text layer (most shop and erection drawings exported from detailing software, specs,
 * letters) reads well; a scanned PDF has no text and the caller is told so. Nothing here looks at the picture.
 * Callers must have checked the user's access to the record before asking for its file.
 */
import { readFile, stat } from "node:fs/promises";
import { filePath, isLocal } from "../../local";
import { privateStorageBytes } from "../../privateStorage";
import { sharedHosting } from "../../tenancy";

const MAX_FILE_BYTES = 80 * 1024 * 1024;
export const MAX_PAGES_PER_READ = 8;
const MAX_CHARS = 14_000;

export type FileText = {
  kind: "pdf" | "text" | "spreadsheet" | "unsupported";
  pageCount?: number;
  /** 1-based pages actually returned (PDF). */
  pages?: number[];
  text: string;
  note?: string;
};

/** "3", "2-5", "1,4,7" → sorted unique 1-based pages within the document, at most MAX_PAGES_PER_READ. */
export function parsePages(spec: unknown, pageCount: number): number[] {
  const wanted = new Set<number>();
  const text =
    typeof spec === "number"
      ? String(spec)
      : typeof spec === "string"
        ? spec
        : "";
  for (const part of text.split(",")) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) continue;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    for (
      let p = Math.min(from, to);
      p <= Math.max(from, to) && wanted.size < 500;
      p++
    )
      if (p >= 1 && p <= pageCount) wanted.add(p);
  }
  const pages = (
    wanted.size
      ? [...wanted]
      : Array.from(
          { length: Math.min(pageCount, MAX_PAGES_PER_READ) },
          (_, i) => i + 1
        )
  ).sort((a, b) => a - b);
  return pages.slice(0, MAX_PAGES_PER_READ);
}

const clip = (text: string, note?: string): { text: string; note?: string } =>
  text.length > MAX_CHARS
    ? {
        text: text.slice(0, MAX_CHARS),
        note: [
          note,
          `Text cut at ${MAX_CHARS} characters; ask for fewer pages or a search term.`,
        ]
          .filter(Boolean)
          .join(" "),
      }
    : { text, note };

/** Lay text items out in reading order: by line (y), then left to right. pdf.js gives them in drawing order. */
function layout(items: Array<{ str?: string; transform?: number[] }>): string {
  const cells = items
    .filter(
      item =>
        typeof item.str === "string" &&
        item.str.trim() &&
        Array.isArray(item.transform)
    )
    .map(item => ({
      text: item.str!.trim(),
      x: item.transform![4],
      y: item.transform![5],
    }));
  cells.sort((a, b) => (Math.abs(a.y - b.y) > 3 ? b.y - a.y : a.x - b.x));
  const lines: string[] = [];
  let lastY: number | null = null;
  for (const cell of cells) {
    if (lastY === null || Math.abs(cell.y - lastY) > 3) lines.push(cell.text);
    else lines[lines.length - 1] += ` ${cell.text}`;
    lastY = cell.y;
  }
  return lines.join("\n");
}

export async function pdfText(
  data: Uint8Array,
  options: { pages?: unknown; search?: string } = {}
): Promise<FileText> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await pdfjs.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  try {
    const pageText = async (n: number) =>
      layout(
        (await (await pdf.getPage(n)).getTextContent()).items as Array<{
          str?: string;
          transform?: number[];
        }>
      );
    const search = options.search?.trim().toLowerCase();
    if (search) {
      // Find the term across the whole document (bounded), and return the pages that contain it.
      const hits: number[] = [];
      const texts = new Map<number, string>();
      const limit = Math.min(pdf.numPages, 400);
      for (let n = 1; n <= limit && hits.length < MAX_PAGES_PER_READ; n++) {
        const text = await pageText(n);
        if (text.toLowerCase().includes(search)) {
          hits.push(n);
          texts.set(n, text);
        }
      }
      if (!hits.length && limit <= MAX_PAGES_PER_READ) {
        // A short file (one drawing sheet) is returned whole on a miss, so a missed term is never mistaken for an unreadable file.
        const all = Array.from({ length: limit }, (_, i) => i + 1);
        const whole = [];
        for (const n of all)
          whole.push(`--- page ${n} ---\n${await pageText(n)}`);
        const found = whole
          .join("")
          .replace(/--- page \d+ ---/g, "")
          .replace(/\s/g, "").length;
        const miss =
          found < 20 * limit
            ? "Little or no text in this file: it looks scanned or image-only and cannot be read here."
            : `The exact term "${options.search}" is not in this file's text, but the file IS readable: its full text follows. Drawings often abbreviate (EMB, PL, EL.) or split words, so read it before saying anything is missing.`;
        return {
          kind: "pdf",
          pageCount: pdf.numPages,
          pages: all,
          ...clip(whole.join("\n\n"), miss),
        };
      }
      const body = hits
        .map(n => `--- page ${n} ---\n${texts.get(n)}`)
        .join("\n\n");
      const note = [
        hits.length
          ? `"${options.search}" found on page(s) ${hits.join(", ")}${hits.length === MAX_PAGES_PER_READ ? " (first matches only)" : ""}.`
          : `"${options.search}" was not found in the text of ${limit} page(s). A miss does not mean the file is unreadable: try another term (drawings abbreviate) or read pages by number.`,
        pdf.numPages > limit
          ? `Only the first ${limit} of ${pdf.numPages} pages were searched.`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      return {
        kind: "pdf",
        pageCount: pdf.numPages,
        pages: hits,
        ...clip(body, note),
      };
    }
    const pages = parsePages(options.pages, pdf.numPages);
    const parts: string[] = [];
    for (const n of pages)
      parts.push(`--- page ${n} ---\n${await pageText(n)}`);
    const letters = parts
      .join("")
      .replace(/--- page \d+ ---/g, "")
      .replace(/\s/g, "").length;
    const note = [
      letters < 20 * pages.length
        ? "Little or no text on these pages: this looks like a scanned or image-only PDF, which cannot be read here. Open it in the viewer."
        : "",
      pdf.numPages > pages.length
        ? `Showing page(s) ${pages.join(", ")} of ${pdf.numPages}. Ask for other pages by number, or search for a term.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      kind: "pdf",
      pageCount: pdf.numPages,
      pages,
      ...clip(parts.join("\n\n"), note || undefined),
    };
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

async function spreadsheetText(data: Buffer): Promise<FileText> {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data as unknown as ArrayBuffer);
  const out: string[] = [];
  for (const sheet of book.worksheets.slice(0, 6)) {
    out.push(`--- sheet "${sheet.name}" (${sheet.rowCount} rows) ---`);
    sheet.eachRow({ includeEmpty: false }, (row, index) => {
      if (index > 200) return;
      const cells = (row.values as unknown[]).slice(1).map(value => {
        const v =
          value && typeof value === "object" && "result" in (value as object)
            ? (value as { result: unknown }).result
            : value && typeof value === "object" && "text" in (value as object)
              ? (value as { text: unknown }).text
              : value;
        return v == null
          ? ""
          : v instanceof Date
            ? v.toISOString().slice(0, 10)
            : String(v);
      });
      out.push(cells.join(" | "));
    });
  }
  return {
    kind: "spreadsheet",
    ...clip(
      out.join("\n"),
      book.worksheets.length > 6
        ? `Only the first 6 of ${book.worksheets.length} sheets are shown.`
        : undefined
    ),
  };
}

const tooLarge = (bytes: number): FileText => ({
  kind: "unsupported",
  text: "",
  note: `The file is ${(bytes / 1_048_576).toFixed(0)} MB, too large to read here. Open it in the viewer.`,
});
const missingFile: FileText = {
  kind: "unsupported",
  text: "",
  note: "The stored file is missing.",
};

/** The file's bytes from wherever this deployment keeps files, or the reason it cannot be read. */
export async function storedBytes(fileKey: string): Promise<Buffer | FileText> {
  // Shared hosting: the company's private files, on disk or in object storage.
  if (sharedHosting()) {
    const stored = await privateStorageBytes(fileKey, MAX_FILE_BYTES);
    if (!stored) return missingFile;
    return stored.data ?? tooLarge(stored.size);
  }
  if (!isLocal())
    return {
      kind: "unsupported",
      text: "",
      note: "Reading file contents is not available in this hosting mode.",
    };
  const target = filePath(fileKey);
  const info = await stat(target).catch(() => null);
  if (!info?.isFile()) return missingFile;
  if (info.size > MAX_FILE_BYTES) return tooLarge(info.size);
  return readFile(target);
}

/** Text of one stored file, chosen by its storage key. */
export async function readStoredFileText(
  fileKey: string,
  fileName: string,
  mimeType: string | null | undefined,
  options: { pages?: unknown; search?: string } = {}
): Promise<FileText> {
  const data = await storedBytes(fileKey);
  if (!Buffer.isBuffer(data)) return data;
  const name = fileName.toLowerCase();
  const type = (mimeType ?? "").toLowerCase();
  if (type.includes("pdf") || name.endsWith(".pdf"))
    return pdfText(new Uint8Array(data), options);
  if (name.endsWith(".xlsx") || type.includes("spreadsheetml"))
    return spreadsheetText(data);
  if (type.startsWith("text/") || /\.(txt|csv|md|json|log)$/.test(name))
    return { kind: "text", ...clip(data.toString("utf8")) };
  return {
    kind: "unsupported",
    text: "",
    note: `This file type (${fileName.split(".").pop()}) cannot be read as text here. Open it in the app.`,
  };
}
