import { Fragment, useState, type ReactNode } from "react";

const LINK = "text-[var(--ks-blue)] underline underline-offset-2 break-words";
/** Web links only: [label](https://…) or a bare https://… address. Anything else stays text. */
export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}
const external = (href: string, label: string, key: number) => (
  <a
    key={key}
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className={LINK}
  >
    {label}
  </a>
);

/** Inline **bold**, `code` and web links; everything else is plain text (never HTML). */
function inline(text: string): ReactNode[] {
  return text
    .split(
      /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g
    )
    .map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4)
        return <strong key={i}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
        return (
          <code
            key={i}
            className="rounded bg-[var(--ks-gray-soft)] px-1 text-[0.92em]"
          >
            {part.slice(1, -1)}
          </code>
        );
      const labelled = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
      if (labelled) {
        const href = safeHref(labelled[2]);
        return href ? (
          external(href, labelled[1], i)
        ) : (
          <Fragment key={i}>{labelled[1]}</Fragment>
        );
      }
      if (/^https?:\/\//.test(part)) {
        const href = safeHref(part);
        if (href) return external(href, part, i);
      }
      return <Fragment key={i}>{part}</Fragment>;
    });
}

/** A drafted document: shown as written, with one button to copy all of it. */
function Draft({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)]">
      <div className="flex items-center justify-between border-b border-[var(--ks-rule)] px-2 py-1">
        <span className="label-caps">Draft</span>
        <button
          type="button"
          className="min-h-7 rounded px-2 text-xs text-[var(--ks-blue)] hover:bg-[var(--ks-gray-soft)]"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              },
              () => {}
            )
          }
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap p-2 font-sans text-[13px] leading-relaxed">
        {text}
      </pre>
    </div>
  );
}

type Block =
  | { type: "p" | "h" | "pre"; text: string }
  | { type: "ul" | "ol"; items: string[] }
  | { type: "table"; rows: string[][] };

export function parseBlocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.trim().startsWith("```")) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith("```"); i++)
        body.push(lines[i]);
      out.push({ type: "pre", text: body.join("\n") });
      continue;
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      out.push({ type: "h", text: h[1] });
      continue;
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line),
      ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      const type = ul ? "ul" : "ol",
        re = ul ? /^\s*[-*•]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/;
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = re.exec(lines[i]);
        if (m) items.push(m[1]);
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length)
          items[items.length - 1] += ` ${lines[i].trim()}`;
        else break;
      }
      i--;
      out.push({ type, items });
      continue;
    }
    if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) {
        const cells = lines[i]
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map(c => c.trim());
        if (!cells.every(c => /^:?-{2,}:?$/.test(c))) rows.push(cells);
      }
      i--;
      out.push({ type: "table", rows });
      continue;
    }
    const para = [line];
    for (
      ;
      i + 1 < lines.length &&
      lines[i + 1].trim() &&
      !/^(\s*[-*•]\s|\s*\d+[.)]\s|#{1,6}\s|\||```)/.test(lines[i + 1]);
      i++
    )
      para.push(lines[i + 1]);
    out.push({ type: "p", text: para.join("\n") });
  }
  return out;
}

/** Small, dependency-free renderer for assistant replies: paragraphs, headings, lists, tables, code. */
export function Markdownish({ text }: { text: string }) {
  return (
    <div className="space-y-2 leading-relaxed">
      {parseBlocks(text).map((b, i) =>
        b.type === "h" ? (
          <p key={i} className="font-semibold">
            {inline(b.text)}
          </p>
        ) : b.type === "pre" ? (
          <Draft key={i} text={b.text} />
        ) : b.type === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {b.items.map((t, j) => (
              <li key={j}>{inline(t)}</li>
            ))}
          </ul>
        ) : b.type === "ol" ? (
          <ol key={i} className="list-decimal space-y-1 pl-5">
            {b.items.map((t, j) => (
              <li key={j}>{inline(t)}</li>
            ))}
          </ol>
        ) : b.type === "table" ? (
          <div key={i} className="overflow-x-auto">
            <table className="ks-table text-xs">
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>
                    {r.map((c, k) =>
                      j === 0 ? (
                        <th key={k}>{inline(c)}</th>
                      ) : (
                        <td key={k}>{inline(c)}</td>
                      )
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            {inline((b as { text: string }).text)}
          </p>
        )
      )}
    </div>
  );
}
