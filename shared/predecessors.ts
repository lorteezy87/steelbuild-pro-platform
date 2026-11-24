/**
 * Predecessors typed as text, the way schedulers write them: "1.2, 3.1SS+2, 3.4FF-1".
 * Each entry is a task's WBS code, an optional link type (FS when left out) and an optional lag in work days.
 */
export type PredLink = {
  predecessorId: number;
  type: "FS" | "SS" | "FF" | "SF";
  lagDays: number;
};
export type ParsedPreds = { preds: PredLink[]; errors: string[] };

export function parsePredecessors(
  text: string,
  wbsToId: (wbs: string) => number | null | undefined,
  selfId: number,
  isSummary: (id: number) => boolean = () => false
): ParsedPreds {
  const preds: PredLink[] = [],
    errors: string[] = [];
  for (const token of String(text ?? "")
    .split(/[,;]+/)
    .map(s => s.trim())
    .filter(Boolean)) {
    const m =
      /^(\d+(?:\.\d+)*)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d{1,3})\s*(?:d|wd|days?)?)?$/i.exec(
        token
      );
    if (!m) {
      errors.push(
        `"${token}" is not a link. Write the WBS number, then the type and lag if needed, like 3.1SS+2.`
      );
      continue;
    }
    const id = wbsToId(m[1]);
    if (!id) {
      errors.push(`There is no task ${m[1]}.`);
      continue;
    }
    if (id === selfId) {
      errors.push(`Task ${m[1]} cannot follow itself.`);
      continue;
    }
    if (isSummary(id)) {
      errors.push(`${m[1]} is a summary row. Link the tasks under it.`);
      continue;
    }
    if (preds.some(p => p.predecessorId === id)) continue;
    preds.push({
      predecessorId: id,
      type: (m[2] || "FS").toUpperCase() as PredLink["type"],
      lagDays: m[3] ? (m[3] === "-" ? -1 : 1) * Number(m[4]) : 0,
    });
  }
  return { preds, errors };
}

/** The text for a task's links: FS with no lag is just the number. Links to tasks without a WBS (other jobs) are counted, not written. */
export function formatPredecessors(
  links: { predecessorId: number; type: string; lagDays: number }[],
  idToWbs: (id: number) => string | null | undefined
): { text: string; external: number } {
  const parts: { wbs: string; text: string }[] = [];
  let external = 0;
  for (const link of links) {
    const wbs = idToWbs(link.predecessorId);
    if (!wbs) {
      external++;
      continue;
    }
    const lag = Math.round(link.lagDays || 0);
    parts.push({
      wbs,
      text: `${wbs}${link.type !== "FS" || lag ? link.type : ""}${lag ? `${lag > 0 ? "+" : ""}${lag}` : ""}`,
    });
  }
  parts.sort((a, b) =>
    a.wbs.localeCompare(b.wbs, undefined, { numeric: true })
  );
  return { text: parts.map(p => p.text).join(", "), external };
}

/**
 * A typical steel package for one erection sequence: detailing through punch, with the usual links.
 * Durations are starting points to edit. One readiness record (site ready) is created and gates Erection.
 */
export type PackageTask = {
  key: string;
  name: string;
  kind: "task" | "milestone";
  durationDays: number;
};
export type PackageLink = {
  from: string;
  to: string;
  type: PredLink["type"];
  lagDays: number;
};
export type SteelPackage = {
  summary: string;
  tasks: PackageTask[];
  links: PackageLink[];
  siteRecord: { ref: string; gates: string };
};
export function steelPackage(options: {
  seq: string;
  area?: string;
  joists?: boolean;
}): SteelPackage {
  const seq = options.seq.trim() || "Seq 1";
  const tasks: PackageTask[] = [],
    links: PackageLink[] = [];
  const add = (
    key: string,
    name: string,
    durationDays: number,
    kind: PackageTask["kind"] = "task"
  ) => {
    tasks.push({
      key,
      name: `${name} ${seq}`,
      kind,
      durationDays: kind === "milestone" ? 0 : durationDays,
    });
    return key;
  };
  const link = (
    from: string,
    to: string,
    type: PredLink["type"] = "FS",
    lagDays = 0
  ) => links.push({ from, to, type, lagDays });
  add("det", "Detailing", 15);
  add("ofa", "Shops submitted", 0, "milestone");
  link("det", "ofa");
  add("rev", "EOR / Architect review", 10);
  link("ofa", "rev");
  add("bfa", "Shops returned", 0, "milestone");
  link("rev", "bfa");
  add("scrub", "Scrub / revise", 5);
  link("bfa", "scrub");
  add("rff", "Released for fabrication", 0, "milestone");
  link("scrub", "rff");
  add("mat", "Material procurement", 20);
  link("det", "mat", "SS", 5);
  add("fab", "Fabrication", 15);
  link("rff", "fab");
  link("mat", "fab");
  add("del", "Delivery to site", 2);
  link("fab", "del", "FF", 2);
  add("ere", "Erection", 10);
  link("del", "ere", "SS", 1);
  add("bolt", "Bolt-up / plumb / weld-out", 6);
  link("ere", "bolt", "SS", 3);
  let last = "bolt";
  if (options.joists) {
    add("js", "Joist & deck submittal", 10);
    link("det", "js", "SS", 5);
    add("jr", "Joist & deck shops returned", 0, "milestone");
    link("js", "jr");
    add("jf", "Joist fabrication", 25);
    link("jr", "jf");
    add("jd", "Joist delivery", 1);
    link("jf", "jd");
    add("jset", "Set joists & bridging", 5);
    link("ere", "jset", "SS", 4);
    link("jd", "jset");
    add("deck", "Metal deck & studs", 6);
    link("jset", "deck", "SS", 2);
    last = "deck";
  }
  add("punch", "Punch / turnover", 0, "milestone");
  link(last, "punch");
  if (last !== "bolt") link("bolt", "punch");
  return {
    summary: `${seq}${options.area?.trim() ? ` – ${options.area.trim()}` : ""}`,
    tasks,
    links,
    siteRecord: {
      ref: `Site ready ${seq} (anchor bolts, footings/slab, access, laydown)`,
      gates: "ere",
    },
  };
}
