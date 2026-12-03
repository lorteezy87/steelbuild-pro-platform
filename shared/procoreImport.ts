/**
 * Reading an RFI or submittal log exported from Procore (CSV or Excel) when the general contractor has not
 * installed the live connection. The export's column headings vary with the project's settings and Procore's
 * version, so headings are matched by meaning, the match is shown to the person before anything is saved, and
 * rows that have neither a number nor a title are skipped.
 */
export type ImportKind = "rfi" | "submittal";
export type ImportField =
  | "number"
  | "title"
  | "status"
  | "dueDate"
  | "ballInCourt"
  | "revision";
export type ImportedRecord = Record<ImportField, string | null> & {
  /** Always false on a record that is kept: the server copies only rows marked not private. */
  private: false;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ")
    .trim();

/** Headings that mean each field, most specific first. Compared after lower-casing and stripping punctuation. */
const HEADINGS: Record<ImportKind, Record<ImportField, string[]>> = {
  rfi: {
    number: ["number", "#", "rfi #", "rfi number", "rfi no", "no", "num"],
    title: ["subject", "title", "rfi subject", "description"],
    status: ["status", "rfi status"],
    dueDate: ["due date", "date due", "due"],
    ballInCourt: [
      "ball in court",
      "bic",
      "assignees",
      "assignee",
      "assigned to",
    ],
    revision: ["revision", "rev"],
  },
  submittal: {
    number: ["number", "#", "submittal #", "submittal number", "no", "num"],
    title: ["title", "submittal title", "description", "subject"],
    status: ["status", "submittal status"],
    dueDate: [
      "final due date",
      "due date",
      "date due",
      "submit by",
      "required on site date",
    ],
    ballInCourt: ["ball in court", "bic", "current approvers", "assigned to"],
    revision: ["rev", "revision", "rev #"],
  },
};
const MAX = {
  number: 64,
  title: 500,
  status: 64,
  ballInCourt: 255,
  revision: 64,
};
export const MAX_IMPORT_ROWS = 5000;

/** Split CSV text into rows of cells. Handles quoted cells, doubled quotes, and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c.trim()));
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) =>
  y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31
    ? `${y}-${pad(m)}-${pad(d)}`
    : null;

/** A date as Procore prints it (MM/DD/YYYY, YYYY-MM-DD, "Dec 10, 2026", with or without a time) as YYYY-MM-DD. */
export function importDay(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(v);
  if (m) return ymd(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/.exec(v);
  if (m) return ymd(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = /^(\d{1,2}) ([A-Za-z]{3})[a-z]*\.?,? (\d{4})/.exec(v);
  if (m) return ymd(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return null;
}

export type ImportPreview = {
  records: ImportedRecord[];
  /** Which heading in the file was used for each field; null when none matched. */
  columns: Record<ImportField, string | null>;
  /** Rows under the headings that had neither a number nor a title. */
  skipped: number;
  /** Due dates that were present but could not be read. */
  unreadDates: number;
  /** Rows marked private in Procore, left out: the job's field crew and other trades must not see them. */
  privateRows: number;
  truncated: boolean;
  problem: string | null;
};

export function readLog(kind: ImportKind, table: string[][]): ImportPreview {
  const wanted = HEADINGS[kind];
  const empty = Object.fromEntries(
    Object.keys(wanted).map(k => [k, null])
  ) as Record<ImportField, string | null>;
  const fail = (problem: string): ImportPreview => ({
    records: [],
    columns: empty,
    skipped: 0,
    unreadDates: 0,
    privateRows: 0,
    truncated: false,
    problem,
  });
  // Exports can start with a title and filter lines: the headings are the first row that names a number and a title.
  let at = -1;
  let index: Record<ImportField, number> | null = null;
  for (let r = 0; r < Math.min(table.length, 25) && at < 0; r++) {
    const heads = table[r].map(norm);
    const found = {} as Record<ImportField, number>;
    for (const field of Object.keys(wanted) as ImportField[]) {
      found[field] = -1;
      for (const name of wanted[field]) {
        const i = heads.findIndex(
          (h, col) => h === name && !Object.values(found).includes(col)
        );
        if (i >= 0) {
          found[field] = i;
          break;
        }
      }
    }
    if (found.number >= 0 && found.title >= 0) {
      at = r;
      index = found;
    }
  }
  if (at < 0 || !index)
    return fail(
      kind === "rfi"
        ? "This does not look like an RFI log: no row has both a Number and a Subject heading."
        : "This does not look like a submittal log: no row has both a Number and a Title heading."
    );
  const columns = { ...empty };
  for (const field of Object.keys(index) as ImportField[])
    if (index[field] >= 0) columns[field] = table[at][index[field]].trim();
  // Fails closed, like the live connection: a row is copied only when its Private column says No. A log
  // exported without that column cannot show which items are private, so nothing in it is copied.
  const privateAt = table[at].findIndex(h =>
    ["private", "is private", "private rfi", "private submittal"].includes(
      norm(h)
    )
  );
  if (privateAt < 0)
    return fail(
      "This export has no Private column, so private items cannot be left out. In Procore, add the Private column to the log view, export again, and import that file."
    );
  const isPrivate = (row: string[]) =>
    !/^(no|n|false|0)$/i.test((row[privateAt] ?? "").trim());
  const cell = (row: string[], field: ImportField, max: number) => {
    const i = index![field];
    const v = i >= 0 ? (row[i] ?? "").replace(/\s+/g, " ").trim() : "";
    return v ? v.slice(0, max) : null;
  };
  const records: ImportedRecord[] = [];
  let skipped = 0,
    unreadDates = 0,
    privateRows = 0,
    truncated = false;
  for (const row of table.slice(at + 1)) {
    const number = cell(row, "number", MAX.number),
      title = cell(row, "title", MAX.title);
    if (!number && !title) {
      skipped++;
      continue;
    }
    if (isPrivate(row)) {
      privateRows++;
      continue;
    }
    if (records.length >= MAX_IMPORT_ROWS) {
      truncated = true;
      break;
    }
    const rawDue = cell(row, "dueDate", 64);
    const dueDate = importDay(rawDue);
    if (rawDue && !dueDate) unreadDates++;
    records.push({
      number,
      title,
      status: cell(row, "status", MAX.status),
      dueDate,
      ballInCourt: cell(row, "ballInCourt", MAX.ballInCourt),
      revision: cell(row, "revision", MAX.revision),
      private: false,
    });
  }
  return {
    records,
    columns,
    skipped,
    unreadDates,
    privateRows,
    truncated,
    problem: records.length
      ? null
      : privateRows
        ? "No row in the file is marked Private: No, so none are copied."
        : "The file has headings but no rows under them.",
  };
}
