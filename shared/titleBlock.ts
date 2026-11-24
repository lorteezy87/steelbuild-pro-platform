/**
 * The three fields read from the PDF's own text inside each box. Scanned sheets have no text: blanks.
 * A lettered sheet number beats a bare one ("PROJ NO 2025-118  SHEET S-301" is S-301).
 */
export function parseTbText(texts: string[]): {
  sheet: string;
  title: string;
  rev: string;
  letter: string;
} {
  const [st, tt, rt] = texts.map(t => String(t || ""));
  const cleanSheet = st.replace(
    /\b(SHEET|DWG|DRAWING|DRAW\.?)\s*(NO\.?|NUMBER|NUM\.?|#)?\s*:?/gi,
    " "
  );
  const cands = [
    ...cleanSheet.matchAll(
      /\b(?:([A-Z]{1,4})([-.]?)|(?!(?:NO|OF|PG)\b)([A-Z]{1,2})([ \t]*[-.]?[ \t]*))(\d{1,4}(?:[.-]\d{1,3})?[A-Z]?)\b|\b(\d{3,5}[A-Z]?)\b/gi
    ),
  ].map(
    x =>
      x[6] ||
      (x[1] || x[3]) + (x[2] || x[4] || "").replace(/[ \t]+/g, "") + x[5]
  );
  const sheet = cands.find(c => /^[A-Z]/i.test(c)) || cands[0] || "";
  const title = tt
    .split("\n")
    .map(l =>
      l.replace(/^\s*(SHEET\s+|DRAWING\s+|DWG\.?\s+)?TITLE\s*:?\s*/i, "").trim()
    )
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const r = tbRev(rt);
  return { sheet: sheet.toUpperCase(), title, rev: r.rev, letter: r.letter };
}

/**
 * The revision a revision box states ('' when none can be read — never a quiet 0). Lettered revisions are review
 * rounds before the numbered issue ("A IFR, B RPC, 0 IFC" is Rev 0): when any revision is numbered, letters are left
 * out; a block with letters alone counts them (A=1, B=2) and says which letter (letter: 'B' for 2).
 */
export function tbRev(rt: string): { rev: string; letter: string } {
  const revs: string[] = [];
  for (const x of String(rt || "").matchAll(
    /\bREV(?:ISION)?(?:\s*(?:NO\.?|#)\s*:?\s*|\s*[:.]\s*|\s+)([0-9]{1,2}|[A-Z])\b/gi
  ))
    revs.push(x[1]);
  for (const x of String(rt || "").matchAll(
    /^\s*([0-9]{1,2}|[A-Z])\s+(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}[/.-]\d{1,2}[/.-]\d{1,2})\b/gim
  ))
    revs.push(x[1]);
  const lone = String(rt || "")
    .trim()
    .match(/^([0-9]{1,2}|[A-Z])$/i);
  if (!revs.length && lone) revs.push(lone[1]);
  const num = revs.filter(v => /^\d+$/.test(v));
  const nums = (
    num.length
      ? num.map(Number)
      : revs.map(v => v.toUpperCase().charCodeAt(0) - 64)
  ).filter(n => n >= 0 && n < 100);
  const rev = nums.length ? String(Math.max(...nums)) : "";
  return {
    rev,
    letter: rev && !num.length ? String.fromCharCode(64 + Number(rev)) : "",
  };
}

/** A date in the revision box text next to the stated revision (a number, or the letter it was read from), as YYYY-MM-DD ('' when none). */
export function tbRevDate(rt: string, rev: string): string {
  if (!rev) return "";
  for (const line of String(rt || "").split("\n")) {
    const m = line.match(
      /^\s*([0-9]{1,2}|[A-Z])\s+(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/
    );
    const iso = line.match(
      /^\s*([0-9]{1,2}|[A-Z])\s+(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})\b/
    );
    if (iso && iso[1].toUpperCase() === rev.toUpperCase())
      return `${iso[2]}-${iso[3].padStart(2, "0")}-${iso[4].padStart(2, "0")}`;
    if (m && m[1].toUpperCase() === rev.toUpperCase()) {
      const y = m[4].length === 2 ? `20${m[4]}` : m[4];
      return `${y}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    }
  }
  return "";
}

/** The erection sequence a title states ("SEQ 4 ROOF FRAMING" → 4), or null. */
export function tbSeqNumber(title: string): number | null {
  const n = String(title || "").match(/\bSEQ(?:UENCE)?\.?[\s#:-]*(\d{1,2})\b/i);
  return n ? Number(n[1]) : null;
}
