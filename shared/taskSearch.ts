/** Task search/picker helpers shared by the tasks router and the dependency picker. */
export type SearchableTask = {
  id: number;
  name: string;
  wbs: string | null;
  projectId: number;
  isSummary: boolean;
  projectCode?: string | null;
};

/** Natural WBS order: 1.2 < 1.10 < 2. */
export function compareWbs(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  const pa = (a ?? "").split(".");
  const pb = (b ?? "").split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = Number(x);
    const ny = Number(y);
    const c =
      Number.isFinite(nx) && Number.isFinite(ny) && x !== "" && y !== ""
        ? nx - ny
        : x.localeCompare(y);
    if (c) return c;
  }
  return 0;
}

/** Server-side search filter: name, job code or WBS prefix; optional summary exclusion; capped. */
export function filterTaskSearch<T extends SearchableTask>(
  rows: T[],
  q: string,
  leavesOnly: boolean,
  limit: number
): T[] {
  const s = q.trim().toLowerCase();
  return rows
    .filter(
      r =>
        (!leavesOnly || !r.isSummary) &&
        (!s ||
          r.name.toLowerCase().includes(s) ||
          (r.projectCode ?? "").toLowerCase().includes(s) ||
          (r.wbs ?? "").toLowerCase().startsWith(s))
    )
    .slice(0, limit);
}

/**
 * Tasks offered when linking a predecessor/successor: only the task's own job, never the task
 * itself, summary rows or tasks already linked in that direction; sorted by WBS.
 */
export function dependencyCandidates<T extends SearchableTask>(
  rows: T[],
  task: { id: number; projectId: number },
  linkedIds: Iterable<number>
): T[] {
  const linked = new Set(linkedIds);
  return rows
    .filter(
      r =>
        r.projectId === task.projectId &&
        r.id !== task.id &&
        !r.isSummary &&
        !linked.has(r.id)
    )
    .sort((a, b) => compareWbs(a.wbs, b.wbs) || a.name.localeCompare(b.name));
}
