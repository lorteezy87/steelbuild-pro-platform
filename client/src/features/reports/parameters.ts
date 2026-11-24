import type { ReportConfig, ReportRunParams } from "../../../../drizzle/schema";

function dateParam(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}
export function paramsFromSearch(
  search = window.location.search
): ReportRunParams {
  const q = new URLSearchParams(search);
  const projectIds = [
    ...new Set(
      (q.get("jobs") ?? "")
        .split(",")
        .filter(Boolean)
        .map(Number)
        .filter(n => Number.isSafeInteger(n) && n > 0)
    ),
  ].slice(0, 500);
  const from = dateParam(q.get("from")),
    to = dateParam(q.get("to"));
  return {
    ...(projectIds.length ? { projectIds } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}
export function paramsQuery(params: ReportRunParams): string {
  const q = new URLSearchParams();
  if (params.projectIds?.length) q.set("jobs", params.projectIds.join(","));
  if (params.from) q.set("from", params.from);
  if (params.to) q.set("to", params.to);
  return q.toString() ? `?${q}` : "";
}
export function templateKeyFromSearch(search: string): string | null {
  const q = new URLSearchParams(search);
  return q.get("run") || q.get("template") || null;
}
/** An explicit run URL can represent all visible jobs/all dates; unrelated query flags cannot. */
export function runParametersReady(
  config: Pick<ReportConfig, "params">,
  search: string
): boolean {
  if (!config.params?.askJob && !config.params?.askRange) return true;
  const params = paramsFromSearch(search);
  if (params.from && params.to && params.from > params.to) return false;
  const q = new URLSearchParams(search);
  if (
    (q.has("from") && !params.from) ||
    (q.has("to") && !params.to) ||
    (q.has("jobs") && !params.projectIds?.length)
  )
    return false;
  return (
    q.get("ran") === "1" ||
    !!(params.projectIds?.length || params.from || params.to)
  );
}
export function reflectParams(params: ReportRunParams) {
  const q = new URLSearchParams(window.location.search);
  for (const key of ["jobs", "from", "to"]) q.delete(key);
  new URLSearchParams(paramsQuery(params)).forEach((v, k) => q.set(k, v));
  q.set("ran", "1");
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}?${q}`
  );
}
