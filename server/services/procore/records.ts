/**
 * Turning Procore's RFIs, submittals and drawing revisions into the few fields shown on a job. Procore's
 * responses are large and vary by account settings, so every field is read defensively and nothing else is kept.
 */
export type ProcoreKind = "rfi" | "submittal" | "drawing";
export const PROCORE_KINDS: ProcoreKind[] = ["rfi", "submittal", "drawing"];

export type ProcoreRecord = {
  kind: ProcoreKind;
  externalId: string;
  number: string | null;
  title: string | null;
  status: string | null;
  dueDate: string | null;
  ballInCourt: string | null;
  revision: string | null;
  discipline: string | null;
  externalUpdatedAt: Date | null;
};

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
const text = (v: unknown, max: number): string | null => {
  if (typeof v === "number") v = String(v);
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
const dayOf = (v: unknown): string | null => {
  const t = typeof v === "string" ? v.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
};
const when = (v: unknown): Date | null => {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** A person or company Procore names, in whichever shape it arrives. */
const nameOf = (v: unknown): string | null => {
  if (typeof v === "string") return text(v, 255);
  const o = obj(v);
  return o ? text(o.name ?? o.login, 255) : null;
};
const names = (v: unknown): string | null => {
  const list = (Array.isArray(v) ? v : [v])
    .map(nameOf)
    .filter((n): n is string => !!n);
  return list.length ? [...new Set(list)].join(", ").slice(0, 255) : null;
};
const statusOf = (v: unknown) => nameOf(v) ?? text(obj(v)?.status, 64);

/**
 * Fails closed: an RFI or submittal is copied only when Procore says plainly that it is not private
 * (`private: false`). Marked private, or with the flag missing or in a form not recognized, it stays out.
 * Drawings carry no such flag.
 */
const KINDS_WITH_PRIVATE: ProcoreKind[] = ["rfi", "submittal"];
export const isShared = (kind: ProcoreKind, r: Record<string, unknown>) =>
  !KINDS_WITH_PRIVATE.includes(kind) ||
  r.private === false ||
  r.private === 0 ||
  r.private === "false";

/** Ids of the items in a list that are not plainly shared: removed here even after a partial read. */
export function withheldIds(kind: ProcoreKind, rows: unknown[]): string[] {
  const ids: string[] = [];
  for (const raw of rows) {
    const r = obj(raw);
    const id = text(r?.id, 32);
    if (r && id && !isShared(kind, r)) ids.push(id);
  }
  return ids;
}

/** True when Procore sent this kind without its private flag at all: nothing of it is copied. */
export function flagMissing(kind: ProcoreKind, rows: unknown[]): boolean {
  return (
    KINDS_WITH_PRIVATE.includes(kind) &&
    rows.length > 0 &&
    rows.every(raw => !obj(raw) || !("private" in obj(raw)!))
  );
}

export function toRecord(
  kind: ProcoreKind,
  raw: unknown
): ProcoreRecord | null {
  const r = obj(raw);
  const externalId = text(r?.id, 32);
  if (!r || !externalId) return null;
  // A private RFI or submittal is meant for the people Procore names on it. It is read with one person's
  // Procore sign-in but shown to the office staff of the whole job here, so it is never copied.
  if (!isShared(kind, r)) return null;
  const base = {
    kind,
    externalId,
    externalUpdatedAt: when(r.updated_at),
    dueDate: null,
    ballInCourt: null,
    revision: null,
    discipline: null,
  };
  if (kind === "rfi")
    return {
      ...base,
      number: text(r.full_number ?? r.number, 64),
      title: text(r.subject ?? r.title, 500),
      status: text(statusOf(r.status), 64),
      dueDate: dayOf(r.due_date),
      ballInCourt: names(r.ball_in_court ?? r.ball_in_courts),
    };
  if (kind === "submittal")
    return {
      ...base,
      number: text(r.formatted_number ?? r.number, 64),
      title: text(r.title, 500),
      status: text(statusOf(r.status), 64),
      dueDate: dayOf(r.due_date ?? r.final_due_date),
      ballInCourt: names(r.ball_in_court),
      revision: text(r.revision, 64),
    };
  const drawing = obj(r.drawing);
  return {
    ...base,
    number: text(r.number ?? drawing?.number, 64),
    title: text(r.title ?? drawing?.title, 500),
    status: text(r.status, 64) ?? (r.current === true ? "current" : null),
    revision: text(r.revision_number ?? r.revision, 64),
    discipline: text(nameOf(r.discipline) ?? nameOf(drawing?.discipline), 128),
    externalUpdatedAt: when(r.updated_at ?? r.received_date),
  };
}

export const PROCORE_PATHS: Record<
  ProcoreKind,
  { path: (projectId: number) => string; query?: Record<string, string> }
> = {
  rfi: { path: id => `/rest/v1.0/projects/${id}/rfis` },
  submittal: { path: id => `/rest/v1.0/projects/${id}/submittals` },
  drawing: {
    path: id => `/rest/v1.0/projects/${id}/drawing_revisions`,
    // The set in use on the job, not every superseded sheet.
    query: { drawing_set_id: "current_set" },
  },
};

/** Where a person opens the record in Procore. */
export function procoreRecordUrl(
  appBase: string,
  procoreProjectId: number,
  kind: ProcoreKind,
  externalId: string
) {
  const tool =
    kind === "rfi"
      ? `rfi/show/${externalId}`
      : kind === "submittal"
        ? `submittal_logs/${externalId}`
        : `drawing_log/view_fullscreen/${externalId}`;
  return `${appBase}/${procoreProjectId}/project/${tool}`;
}
