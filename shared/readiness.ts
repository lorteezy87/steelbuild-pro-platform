/**
 * Readiness: the things that must be true before a task can start, tracked as records and attached to tasks as gates.
 * A drawing approval, a material delivery, shop fabrication, site readiness. An open gate with a forecast date holds
 * the task's start until the work day after that date; an open gate with no date is an unknown the schedule cannot place.
 */
export const READINESS_KINDS = {
  drawing: {
    label: "Drawing approval",
    short: "D",
    noun: "approved drawings",
    states: {
      open: "Not submitted",
      pending: "Out for approval",
      complete: "Approved",
    },
  },
  material: {
    label: "Material",
    short: "M",
    noun: "material",
    states: { open: "Not ordered", pending: "On order", complete: "Received" },
  },
  fab: {
    label: "Fabrication",
    short: "F",
    noun: "fabrication",
    states: {
      open: "Not started",
      pending: "In fab",
      complete: "Fab complete",
    },
  },
  site: {
    label: "Site readiness",
    short: "S",
    noun: "site readiness",
    states: {
      open: "Not confirmed",
      pending: "Date confirmed",
      complete: "Site ready",
    },
  },
} as const;
export type ReadinessKind = keyof typeof READINESS_KINDS;
export const READINESS_KIND_KEYS = Object.keys(
  READINESS_KINDS
) as ReadinessKind[];
export const READINESS_STATUSES = ["open", "pending", "complete"] as const;
export type ReadinessStatus = (typeof READINESS_STATUSES)[number];
export const READINESS_LINKS = {
  none: "Not linked",
  log: "Log item (submittal, RFI…)",
  delivery: "Delivery",
  sheet: "Drawing sheet",
} as const;
export type ReadinessLink = keyof typeof READINESS_LINKS;
export const READINESS_LINK_KEYS = Object.keys(
  READINESS_LINKS
) as ReadinessLink[];

export type ReadinessRecord = {
  id: number;
  kind: ReadinessKind;
  ref: string;
  status: ReadinessStatus;
  forecastDate: string | null;
  actualDate: string | null;
  linkType: ReadinessLink;
  linkId: number | null;
  notes?: string | null;
};
/** What the linked app record says right now. `missing` = the link points at something that no longer exists. */
export type LinkedState =
  | {
      label: string;
      status: ReadinessStatus;
      date: string | null;
      actual: string | null;
    }
  | { missing: true };
export type ResolvedRecord = ReadinessRecord & {
  /** Where status and dates came from. */ source: "entered" | "linked";
  linkLabel: string | null;
  linkMissing: boolean;
};

/** A linked record follows the app record it points at; its own forecast date is the fallback when the app record has none. */
export function resolveRecord(
  rec: ReadinessRecord,
  linked?: LinkedState | null
): ResolvedRecord {
  if (rec.linkType === "none" || rec.linkId == null || !linked)
    return { ...rec, source: "entered", linkLabel: null, linkMissing: false };
  if ("missing" in linked)
    return { ...rec, source: "entered", linkLabel: null, linkMissing: true };
  return {
    ...rec,
    status: linked.status,
    forecastDate: linked.date ?? rec.forecastDate,
    actualDate:
      linked.actual ?? (linked.status === "complete" ? rec.actualDate : null),
    source: "linked",
    linkLabel: linked.label,
    linkMissing: false,
  };
}

/** Status of a delivery as a material gate. A short or damaged load is not "received" for the work that needs it. */
export function deliveryState(d: {
  loadNumber: string | null;
  description: string | null;
  status: string;
  needDate: string | null;
  promisedDate: string | null;
  shippedDate: string | null;
  receivedDate: string | null;
}): Exclude<LinkedState, { missing: true }> {
  const label =
    `Load ${d.loadNumber ?? "?"}${d.description ? ` · ${d.description}` : ""}`.slice(
      0,
      120
    );
  if (d.status === "received")
    return {
      label,
      status: "complete",
      date: d.receivedDate,
      actual: d.receivedDate,
    };
  const date = d.promisedDate ?? d.needDate;
  return {
    label:
      d.status === "received_short"
        ? `${label} (received short)`
        : d.status === "damaged"
          ? `${label} (damaged)`
          : label,
    status: "pending",
    date,
    actual: null,
  };
}
export function logState(i: {
  appName: string;
  number: number;
  title: string;
  dueDate: string | null;
  closedAt: Date | string | null;
}): Exclude<LinkedState, { missing: true }> {
  const closed = i.closedAt
    ? new Date(i.closedAt).toISOString().slice(0, 10)
    : null;
  return {
    label: `${i.appName} #${i.number} · ${i.title}`.slice(0, 120),
    status: closed ? "complete" : "pending",
    date: closed ?? i.dueDate,
    actual: closed,
  };
}
export function sheetState(s: {
  sheetNumber: string;
  title: string | null;
  status: string;
  sentDate: string | null;
  returnedDate: string | null;
}): Exclude<LinkedState, { missing: true }> {
  const label = `${s.sheetNumber}${s.title ? ` · ${s.title}` : ""}`.slice(
    0,
    120
  );
  if (s.status === "REL")
    return {
      label,
      status: "complete",
      date: s.returnedDate,
      actual: s.returnedDate,
    };
  return {
    label,
    status: s.status === "DET" ? "open" : "pending",
    date: null,
    actual: null,
  };
}

export type GateHold = {
  /** The task cannot start until the work day after this date. */ holdUntil:
    | string
    | null;
  /** The record that sets it. */ holdRef: number | null;
  open: ResolvedRecord[];
  unknown: ResolvedRecord[];
};
/** The latest forecast among a task's open gates. Completed gates hold nothing. */
export function gateHold(gates: ResolvedRecord[]): GateHold {
  const open = gates.filter(g => g.status !== "complete");
  let holdUntil: string | null = null,
    holdRef: number | null = null;
  for (const g of open)
    if (g.forecastDate && (holdUntil == null || g.forecastDate > holdUntil)) {
      holdUntil = g.forecastDate;
      holdRef = g.id;
    }
  return {
    holdUntil,
    holdRef,
    open,
    unknown: open.filter(g => !g.forecastDate),
  };
}

export type KindReadiness = "na" | "ok" | "pending" | "risk" | "late";
export type TaskReadiness = {
  byKind: Record<ReadinessKind, KindReadiness>;
  /** Not started and at least one gate is still open. */
  waiting: boolean;
  /** An open gate is what holds the start, or the start is within ten work days and a gate is still open. */
  blocked: boolean;
  /** The open gate that sets the start date, if one does. */
  heldBy: number | null;
  open: number;
  unknown: number;
};
/**
 * `driver` is what the scheduler said set the task's start ("gate:12", "pred:…", "snet"…). `workDaysToStart` is from
 * today to the scheduled start (negative = the start is in the past).
 */
export function taskReadiness(
  gates: ResolvedRecord[],
  task: {
    started: boolean;
    done: boolean;
    summary: boolean;
    driver: string | null;
    workDaysToStart: number | null;
  }
): TaskReadiness {
  const hold = gateHold(gates);
  const heldBy = task.driver?.startsWith("gate:")
    ? Number(task.driver.slice(5))
    : null;
  const byKind = {} as Record<ReadinessKind, KindReadiness>;
  for (const kind of READINESS_KIND_KEYS) {
    const own = gates.filter(g => g.kind === kind);
    if (!own.length) byKind[kind] = "na";
    else if (own.every(g => g.status === "complete")) byKind[kind] = "ok";
    else if (own.some(g => g.status !== "complete" && !g.forecastDate))
      byKind[kind] = "risk";
    else
      byKind[kind] =
        heldBy != null && own.some(g => g.id === heldBy) ? "late" : "pending";
  }
  const waiting =
    !task.summary && !task.done && !task.started && hold.open.length > 0;
  const blocked =
    waiting &&
    (heldBy != null ||
      (task.workDaysToStart != null && task.workDaysToStart <= 10));
  return {
    byKind,
    waiting,
    blocked,
    heldBy: waiting ? heldBy : null,
    open: hold.open.length,
    unknown: hold.unknown.length,
  };
}
