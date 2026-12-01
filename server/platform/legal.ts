import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { escapeHtml } from "../services/mail";

/**
 * The legal documents people accept at signup, kept as plain Markdown in the repository's `legal/`
 * folder and served from the platform host at /legal/terms, /legal/privacy and /legal/dpa.
 *
 * To change a document: edit the .md file, change TERMS_VERSION, deploy. Only the small subset of
 * Markdown these documents use is supported; everything is HTML-escaped first, so a document can
 * never inject markup or script into the page.
 */
export const LEGAL_DOCUMENTS = {
  terms: "Terms of Service",
  privacy: "Privacy Policy",
  dpa: "Data Processing Agreement",
} as const;
export type LegalDocument = keyof typeof LEGAL_DOCUMENTS;

export const isLegalDocument = (value: string): value is LegalDocument =>
  Object.hasOwn(LEGAL_DOCUMENTS, value);

const legalFile = (doc: LegalDocument, env: NodeJS.ProcessEnv = process.env) =>
  path.join(path.resolve(env.LEGAL_DIR || "legal"), `${doc}.md`);

export const legalDocumentExists = (
  doc: LegalDocument,
  env: NodeJS.ProcessEnv = process.env
) => existsSync(legalFile(doc, env));

/** Bold, italic and links inside a line that has already been HTML-escaped. */
function inline(escaped: string) {
  return (
    escaped
      .replace(
        /\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g,
        '<a href="$2" rel="noopener noreferrer">$1</a>'
      )
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>")
      // _italic_ as well, only between spaces or line ends so names like snake_case stay as they are.
      .replace(/(^|\s)_([^_]+)_(?=\s|$)/g, "$1<em>$2</em>")
  );
}

export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map(cell => inline(escapeHtml(cell.trim())));
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${inline(escapeHtml(heading[2]))}</h${level}>`);
      i++;
      continue;
    }
    const list = /^(\s*)(-|\d+\.)\s+/.exec(line);
    if (list) {
      const ordered = list[2] !== "-";
      const items: string[] = [];
      while (i < lines.length) {
        const item = /^\s*(-|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (!item || (item[1] !== "-") !== ordered) break;
        items.push(`<li>${inline(escapeHtml(item[2]))}</li>`);
        i++;
      }
      out.push(
        `<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`
      );
      continue;
    }
    if (
      line.trim().startsWith("|") &&
      /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")
    ) {
      const head = cells(line);
      i += 2;
      const rows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(
          `<tr>${cells(lines[i])
            .map(cell => `<td>${cell}</td>`)
            .join("")}</tr>`
        );
        i++;
      }
      out.push(
        `<div class="table"><table><thead><tr>${head
          .map(cell => `<th scope="col">${cell}</th>`)
          .join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
      );
      continue;
    }
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,3}\s|\s*(-|\d+\.)\s|\s*\|)/.test(lines[i])
    ) {
      paragraph.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${inline(escapeHtml(paragraph.join(" ")))}</p>`);
  }
  return out.join("\n");
}

const cache = new Map<string, { mtimeMs: number; html: string }>();

/** The document as HTML, or null when its file is not present. Re-read when the file changes. */
export function legalHtml(doc: LegalDocument): string | null {
  const file = legalFile(doc);
  let mtimeMs: number;
  try {
    mtimeMs = statSync(file).mtimeMs;
  } catch {
    return null;
  }
  const cached = cache.get(file);
  if (cached?.mtimeMs === mtimeMs) return cached.html;
  const html = renderMarkdown(readFileSync(file, "utf8"));
  cache.set(file, { mtimeMs, html });
  return html;
}
