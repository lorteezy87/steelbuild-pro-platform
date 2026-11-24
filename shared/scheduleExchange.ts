/**
 * Schedule import and export.
 *  - MS Project: reads the XML format (File > Save As > XML Format). Tasks, outline, durations, links with type and lag,
 *    milestones, the three constraints the app has, and percent complete come across.
 *  - CSV: one row per task for a spreadsheet.
 */
export type ImportTask = {
  key: string;
  parentKey: string | null;
  name: string;
  kind: "task" | "milestone";
  durationDays: number;
  constraintType: "asap" | "snet" | "mso" | "fnlt";
  constraintDate: string | null;
  percentComplete: number;
};
export type ImportLink = {
  from: string;
  to: string;
  type: "FS" | "SS" | "FF" | "SF";
  lagDays: number;
};
export type ScheduleImport = {
  name: string;
  tasks: ImportTask[];
  links: ImportLink[];
  /** Things the file had that were left out, in plain words. */ notes: string[];
};

type Node = { tag: string; text: string; children: Node[] };
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(
          e[1].toLowerCase() === "x"
            ? parseInt(e.slice(2), 16)
            : Number(e.slice(1))
        )
      : (ENTITIES[e] ?? whole)
  );
/** A small XML reader: elements and their text. Attributes, comments, declarations and processing instructions are skipped. */
export function parseXml(xml: string): Node | null {
  const root: Node = { tag: "", text: "", children: [] };
  const stack = [root];
  const re =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      if (stack.length > 1 && top.tag === m[2]) stack.pop();
      else return null;
    } else if (m[3]) {
      const node: Node = { tag: m[3], text: "", children: [] };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decode(m[6]);
  }
  return stack.length === 1 && root.children.length === 1
    ? root.children[0]
    : null;
}

const kid = (node: Node, tag: string) =>
  node.children.find(c => c.tag === tag)?.text.trim() ?? null;
const hours = (iso: string | null) => {
  const m = /^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?/.exec(
    iso ?? ""
  );
  return m
    ? Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 60
    : 0;
};
const LINK_TYPES = ["FF", "FS", "SF", "SS"] as const;

export function parseMsProject(
  xml: string,
  fileName = "MS Project schedule"
): ScheduleImport {
  const root = parseXml(xml);
  const taskNodes =
    root?.children
      .find(c => c.tag === "Tasks")
      ?.children.filter(c => c.tag === "Task") ?? [];
  if (!root || root.tag !== "Project" || !taskNodes.length)
    throw new Error(
      "That is not an MS Project XML file. In MS Project use File > Save As and choose XML Format (*.xml)."
    );
  const minutesPerDay = Number(kid(root, "MinutesPerDay")) || 480;
  const notes: string[] = [];
  const tasks: ImportTask[] = [],
    links: ImportLink[] = [];
  const stack: { level: number; key: string }[] = [];
  const pending: {
    to: string;
    uid: string;
    type: ImportLink["type"];
    lagDays: number;
  }[] = [];
  let dropped = 0,
    otherConstraints = 0;
  for (const t of taskNodes) {
    const uid = kid(t, "UID"),
      name = kid(t, "Name");
    if (!uid || uid === "0" || !name || kid(t, "IsNull") === "1") {
      dropped++;
      continue;
    }
    const level = Math.max(1, Number(kid(t, "OutlineLevel")) || 1);
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const milestone = kid(t, "Milestone") === "1";
    const days =
      Math.round(((hours(kid(t, "Duration")) * 60) / minutesPerDay) * 100) /
      100;
    const ct = Number(kid(t, "ConstraintType") || 0),
      cd = kid(t, "ConstraintDate")?.slice(0, 10) ?? null;
    const constraintType =
      cd && ct === 2
        ? "mso"
        : cd && ct === 4
          ? "snet"
          : cd && ct === 7
            ? "fnlt"
            : "asap";
    if (ct !== 0 && constraintType === "asap") otherConstraints++;
    tasks.push({
      key: uid,
      parentKey: stack[stack.length - 1]?.key ?? null,
      name: name.slice(0, 255),
      kind: milestone || days === 0 ? "milestone" : "task",
      durationDays: milestone ? 0 : Math.min(2000, Math.max(0, days)),
      constraintType,
      constraintDate: constraintType === "asap" ? null : cd,
      percentComplete: Math.min(
        100,
        Math.max(0, Number(kid(t, "PercentComplete")) || 0)
      ),
    });
    stack.push({ level, key: uid });
    for (const link of t.children.filter(c => c.tag === "PredecessorLink")) {
      const from = kid(link, "PredecessorUID");
      // LinkLag is in tenths of a minute.
      if (from)
        pending.push({
          to: uid,
          uid: from,
          type: LINK_TYPES[Number(kid(link, "Type") ?? 1)] ?? "FS",
          lagDays: Math.round(
            Number(kid(link, "LinkLag") || 0) / 10 / minutesPerDay
          ),
        });
    }
  }
  if (!tasks.length) throw new Error("The file has no tasks to import.");
  const keys = new Set(tasks.map(t => t.key));
  const parents = new Set(tasks.map(t => t.parentKey).filter(Boolean));
  // A summary row is never a milestone here, whatever duration the file gives it.
  for (const t of tasks) if (parents.has(t.key)) t.kind = "task";
  let summaryLinks = 0,
    missing = 0;
  for (const l of pending) {
    if (!keys.has(l.uid)) {
      missing++;
      continue;
    }
    // The app links detail tasks only; a link to or from a summary row has no direct equivalent.
    if (parents.has(l.uid) || parents.has(l.to)) {
      summaryLinks++;
      continue;
    }
    if (l.uid !== l.to && !links.some(x => x.from === l.uid && x.to === l.to))
      links.push({
        from: l.uid,
        to: l.to,
        type: l.type,
        lagDays: Math.max(-365, Math.min(365, l.lagDays)),
      });
  }
  if (summaryLinks)
    notes.push(
      `${summaryLinks} link${summaryLinks === 1 ? "" : "s"} to or from summary rows left out (the app links detail tasks only).`
    );
  if (missing)
    notes.push(
      `${missing} link${missing === 1 ? "" : "s"} to tasks not in the file left out.`
    );
  if (otherConstraints)
    notes.push(
      `${otherConstraints} constraint${otherConstraints === 1 ? "" : "s"} of a kind the app does not have (for example As Late As Possible) imported as As Soon As Possible.`
    );
  if (dropped > 1)
    notes.push(`${dropped - 1} blank row${dropped === 2 ? "" : "s"} skipped.`);
  notes.push(
    "Not imported: resources and assignments, calendars, actual dates, baselines, costs and notes. Dates are recalculated on this job's calendar from the links and durations."
  );
  return {
    name: (kid(root, "Title") || kid(root, "Name") || fileName)
      .replace(/\.xml$/i, "")
      .slice(0, 120),
    tasks,
    links,
    notes,
  };
}

/** One cell of CSV: quoted when it holds a comma, quote or line break; a leading = + - @ is neutralised so a spreadsheet never runs it as a formula. */
export function csvCell(value: unknown): string {
  let s = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: unknown[][]) =>
  rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
