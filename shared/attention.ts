import { diffDays } from "./drawings";

/**
 * The control room's attention queue: one ranked list of the things across every active job that a
 * project manager should act on today, each pointing straight at the record. It is a presentation
 * layer over the exception data the portfolio already gathers — no new queries — so what shows here
 * always agrees with the panels below it.
 */

export type AttentionSeverity = "high" | "medium" | "low";

export type AttentionKind =
  | "delay_notice"
  | "load_late"
  | "load_risk"
  | "task_blocked"
  | "task_slip"
  | "rfi_aging"
  | "milestone";

export type AttentionItem = {
  /** Stable, unique within a list, so the client can key rows without reordering surprises. */
  key: string;
  kind: AttentionKind;
  severity: AttentionSeverity;
  projectId: number | null;
  projectCode: string | null;
  /** What it is, in a few words. */
  title: string;
  /** Short context: fabricator, WBS, the open count, etc. May be empty. */
  detail: string;
  /** The date that matters (need-on-site, finish, SLA due), YYYY-MM-DD, or null. */
  date: string | null;
  /** Days past `date` (positive = overdue), for the label and the sort. Null when undated. */
  overdueDays: number | null;
  /** Where the row goes. Matches the deep links the portfolio panels already use. */
  href: string;
};

export type AttentionInput = {
  today: string;
  deliveries: {
    id: number;
    projectId: number;
    projectCode: string | null;
    loadNumber: string;
    sequenceName: string | null;
    fabricatorName: string | null;
    needDate: string | null;
    risk: "late" | "at_risk";
  }[];
  tasks: {
    id: number;
    projectId: number;
    projectCode: string | null;
    name: string;
    wbs: string | null;
    finishDate: string | null;
    health: "delayed" | "at_risk" | "blocked";
    isCritical: boolean;
  }[];
  notices: {
    id: number;
    projectId: number | null;
    projectCode: string | null;
    title: string;
    label: string;
    /** "ok" | "at_risk" | "delayed" from the SLA clock. */
    slaStatus: string;
    /** YYYY-MM-DD the notice is due to go out, or null. */
    slaDue: string | null;
  }[];
  milestones: {
    id: number;
    projectId: number;
    projectCode: string | null;
    name: string;
    finishDate: string | null;
    health: string;
  }[];
  /** Open RFI counts by age, rolled up (the portfolio only aggregates RFIs, it has no per-item link). */
  rfi: { open15to30: number; open30plus: number };
};

const RANK: Record<AttentionSeverity, number> = { high: 0, medium: 1, low: 2 };

const overdue = (date: string | null, today: string) =>
  date ? diffDays(date, today) : null;

/** One RFI-log link, at the age of the oldest bucket that has anything in it. */
function rfiItem(rfi: AttentionInput["rfi"]): AttentionItem | null {
  if (rfi.open30plus > 0)
    return {
      key: "rfi-30",
      kind: "rfi_aging",
      severity: "medium",
      projectId: null,
      projectCode: null,
      title: `${rfi.open30plus} ${rfi.open30plus === 1 ? "RFI" : "RFIs"} open 30+ days`,
      detail: "Chase a response or escalate",
      date: null,
      overdueDays: null,
      href: "/logs/rfi",
    };
  if (rfi.open15to30 > 0)
    return {
      key: "rfi-15",
      kind: "rfi_aging",
      severity: "low",
      projectId: null,
      projectCode: null,
      title: `${rfi.open15to30} ${rfi.open15to30 === 1 ? "RFI" : "RFIs"} open 15+ days`,
      detail: "Follow up before they stall the work",
      date: null,
      overdueDays: null,
      href: "/logs/rfi",
    };
  return null;
}

/**
 * Rank the attention items, most urgent first. Order is severity, then most overdue, then soonest
 * date, then job code — so a late load on a job with a passed need-date sits above an at-risk one.
 */
export function rankAttention(input: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const n of input.notices) {
    const severity: AttentionSeverity =
      n.slaStatus === "delayed"
        ? "high"
        : n.slaStatus === "at_risk"
          ? "medium"
          : "low";
    items.push({
      key: `notice-${n.id}`,
      kind: "delay_notice",
      severity,
      projectId: n.projectId,
      projectCode: n.projectCode,
      title: n.title || "Delay notice",
      detail:
        n.label +
        (severity === "high"
          ? " · notice window passed"
          : severity === "medium"
            ? " · notice due soon"
            : " · open"),
      date: n.slaDue,
      overdueDays: overdue(n.slaDue, input.today),
      href: n.projectId
        ? `/jobs/${n.projectId}/logs/delay/${n.id}`
        : `/logs/delay/${n.id}`,
    });
  }

  for (const d of input.deliveries) {
    const late = d.risk === "late";
    items.push({
      key: `load-${d.id}`,
      kind: late ? "load_late" : "load_risk",
      severity: late ? "high" : "medium",
      projectId: d.projectId,
      projectCode: d.projectCode,
      title: `Load ${d.loadNumber} ${late ? "late" : "at risk"}`,
      detail: [d.fabricatorName, d.sequenceName].filter(Boolean).join(" · "),
      date: d.needDate,
      overdueDays: overdue(d.needDate, input.today),
      href: `/jobs/${d.projectId}/deliveries/${d.id}`,
    });
  }

  for (const t of input.tasks) {
    const blocked = t.health === "blocked";
    items.push({
      key: `task-${t.id}`,
      kind: blocked ? "task_blocked" : "task_slip",
      severity: blocked ? "high" : t.isCritical ? "medium" : "low",
      projectId: t.projectId,
      projectCode: t.projectCode,
      title: blocked
        ? `Blocked: ${t.name}`
        : `${t.isCritical ? "Critical task slipping" : "Task slipping"}: ${t.name}`,
      detail: t.wbs ? `WBS ${t.wbs}` : "",
      date: t.finishDate,
      overdueDays: overdue(t.finishDate, input.today),
      href: `/jobs/${t.projectId}/tasks?task=${t.id}`,
    });
  }

  for (const m of input.milestones) {
    const slipping = m.health === "blocked" || m.health === "delayed";
    items.push({
      key: `ms-${m.id}`,
      kind: "milestone",
      severity: slipping ? "medium" : "low",
      projectId: m.projectId,
      projectCode: m.projectCode,
      title: `Milestone: ${m.name}`,
      detail: slipping ? "Health at risk" : "Coming up",
      date: m.finishDate,
      overdueDays: overdue(m.finishDate, input.today),
      href: `/jobs/${m.projectId}/tasks?task=${m.id}`,
    });
  }

  const rfi = rfiItem(input.rfi);
  if (rfi) items.push(rfi);

  return items.sort((a, b) => {
    if (RANK[a.severity] !== RANK[b.severity])
      return RANK[a.severity] - RANK[b.severity];
    const ao = a.overdueDays ?? -Infinity;
    const bo = b.overdueDays ?? -Infinity;
    if (ao !== bo) return bo - ao; // more overdue first
    if (a.date !== b.date)
      return (a.date ?? "9999").localeCompare(b.date ?? "9999");
    return (a.projectCode ?? "").localeCompare(b.projectCode ?? "");
  });
}

/** How many of each severity, for the panel's heading. */
export function attentionCounts(items: AttentionItem[]) {
  return {
    high: items.filter(i => i.severity === "high").length,
    medium: items.filter(i => i.severity === "medium").length,
    low: items.filter(i => i.severity === "low").length,
    total: items.length,
  };
}
