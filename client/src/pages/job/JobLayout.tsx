import { t as tr } from "@/lib/i18n";
import { usePlanModules } from "@/lib/plan";
import { WatchItems } from "@/features/assistant/WatchItems";
import { Button } from "@/components/ui/button";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { CostHealth, Pill, ScheduleHealth } from "@/components/ks/Status";
import { errMsg, fmtDate, fmtTons } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { usePrefs } from "@/lib/prefs";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { PROJECT_STATES } from "@shared/domain";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  LayoutGrid,
  Pin,
  PinOff,
  RefreshCw,
} from "lucide-react";
import { ScrollTabs } from "@/components/ks/ScrollTabs";
import { useIsMobile } from "@/hooks/useMobile";
import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  type ComponentType,
  type LazyExoticComponent,
} from "react";
import { Link, Redirect, useLocation } from "wouter";
import { toast } from "sonner";
import { JobProvider, type JobParams } from "./JobContext";

type Tab = {
  key: string;
  label: string;
  component: LazyExoticComponent<ComponentType>;
  priv?: string;
  fin?: boolean;
  office?: boolean;
};

const TABS: Tab[] = [
  {
    key: "overview",
    label: "Overview",
    component: lazy(() => import("./Overview")),
  },
  { key: "risks", label: "Risks", component: lazy(() => import("./Risks")) },
  {
    key: "schedule",
    label: "Schedule",
    component: lazy(() => import("./Schedule")),
  },
  {
    key: "lookahead",
    label: "Look-ahead",
    component: lazy(() => import("./Lookahead")),
  },
  {
    key: "tasks",
    label: "Sequences & Tasks",
    component: lazy(() => import("./Tasks")),
  },
  {
    key: "readiness",
    label: "Readiness",
    component: lazy(() => import("./Readiness")),
  },
  { key: "board", label: "Board", component: lazy(() => import("./Board")) },
  {
    key: "deliveries",
    label: "Deliveries",
    component: lazy(() => import("./Deliveries")),
  },
  {
    key: "daily",
    label: "Daily Reports",
    component: lazy(() => import("./DailyReports")),
  },
  { key: "notes", label: "Notes", component: lazy(() => import("./Notes")) },
  { key: "logs", label: "Logs", component: lazy(() => import("./Logs")) },
  {
    key: "drawings",
    label: "Drawings",
    component: lazy(() => import("./Drawings")),
  },
  { key: "model", label: "Model", component: lazy(() => import("./Model")) },
  {
    key: "lifts",
    label: "Lift plans",
    component: lazy(() => import("./Lifts")),
  },
  {
    key: "safety",
    label: "Safety",
    component: lazy(() => import("./Safety")),
  },
  {
    key: "financials",
    label: "Financials",
    component: lazy(() => import("./Financials")),
    fin: true,
  },
  {
    key: "procore",
    label: "Procore",
    component: lazy(() => import("./Procore")),
    // Office staff only: the records are copied with one person's Procore access (server/routers/procore.ts).
    office: true,
  },
  {
    key: "photos",
    label: "Photos",
    component: lazy(() => import("./Photos")),
  },
  {
    key: "documents",
    label: "Documents",
    component: lazy(() => import("./Documents")),
  },
  {
    key: "baselines",
    label: "Baselines",
    component: lazy(() => import("./Baselines")),
  },
  { key: "team", label: "Team", component: lazy(() => import("./Team")) },
  {
    key: "activity",
    label: "Activity",
    component: lazy(() => import("./Activity")),
  },
];

/**
 * On a computer the sections used every day stay in the row and the rest sit in a labelled "More" menu, so no
 * section is cut off at the edge with nothing to say it exists. A phone keeps the scrolling row and its picker.
 */
const EVERYDAY = new Set([
  "overview",
  "risks",
  "schedule",
  "lookahead",
  "tasks",
  "deliveries",
  "daily",
  "drawings",
  "logs",
  "financials",
]);
const MORE_GROUPS: { label: string; keys: string[] }[] = [
  { label: "Plan", keys: ["readiness", "board", "baselines"] },
  { label: "Field", keys: ["photos", "safety", "lifts", "model", "notes"] },
  { label: "Records", keys: ["documents", "procore", "activity"] },
  { label: "Job", keys: ["team"] },
];

const stateTone = (s: string) =>
  s === "active"
    ? "green"
    : s === "on_hold"
      ? "amber"
      : s === "cancelled"
        ? "red"
        : s === "completed"
          ? "blue"
          : "gray";

export default function JobLayout({
  params,
}: {
  params: { id: string; tab?: string; a?: string; b?: string };
}) {
  const id = Number(params.id);
  const tabKey = params.tab ?? "overview";
  const jp = useMemo<JobParams>(
    () => ({ id, tab: tabKey, a: params.a, b: params.b }),
    [id, tabKey, params.a, params.b]
  );
  const q = trpc.projects.get.useQuery(
    { id },
    { enabled: Number.isFinite(id) }
  );
  const {
    ref,
    isAdmin,
    userName,
    companyName,
    isLoading: refLoading,
    error: refError,
  } = useRefData();
  const utils = trpc.useUtils();
  const onPlan = usePlanModules();
  const { prefs, update, saving } = usePrefs();
  const pinned = prefs.home.pinnedJobIds.includes(id);
  const phone = useIsMobile();
  const [, navigate] = useLocation();
  const reforecast = trpc.projects.reforecast.useMutation({
    onSuccess: r => {
      toast.success(
        (r as { message?: string })?.message ?? "Reforecast complete."
      );
      utils.projects.get.invalidate({ id });
      utils.tasks.list.invalidate({ projectId: id });
    },
    onError: e => toast.error(errMsg(e)),
  });
  const refetch = useCallback(() => void q.refetch(), [q]);

  if (q.isLoading || refLoading) return <Loading label="Loading job…" />;
  if (refError || !ref)
    return (
      <ErrorState
        error={refError ?? { message: "Access information unavailable" }}
      />
    );
  if (q.error || !q.data)
    return <ErrorState error={q.error ?? { message: "Job not found" }} />;

  const moduleAccess =
    isAdmin || ["full", "team_member"].includes(ref.me.accessType);
  if (!moduleAccess && tabKey !== "logs")
    return <Redirect to={`/jobs/${id}/logs`} replace />;

  const { project: p, companies, tons, canFinancials, counts } = q.data;
  const gc = companies.find(c => c.role === "gc");
  const fab = companies.find(c => c.role === "fabricator");
  const tabs = TABS.filter(
    t =>
      (moduleAccess || t.key === "logs") &&
      (!t.fin || (canFinancials && onPlan("financials"))) &&
      (t.key !== "model" || onPlan("model")) &&
      (!t.office || isAdmin || ref.me.accessType === "full")
  );
  const active = tabs.find(t => t.key === tabKey) ?? tabs[0];
  const Active = active.component;
  // A section opened from "More" joins the row while it is open, so the row always shows where you are.
  const rowTabs = phone
    ? tabs
    : tabs.filter(t => EVERYDAY.has(t.key) || t.key === active.key);
  const moreGroups = phone
    ? []
    : MORE_GROUPS.map(g => ({
        label: g.label,
        tabs: g.keys
          .map(k => tabs.find(t => t.key === k))
          .filter((t): t is Tab => !!t),
      })).filter(g => g.tabs.length);
  const tabHref = (key: string) =>
    key === "overview" ? `/jobs/${id}` : `/jobs/${id}/${key}`;
  const late =
    p.deadline && p.projectedFinish && p.projectedFinish > p.deadline;
  const privs = q.data.privileges as string[];
  const canReforecast =
    privs.includes("project.edit") || privs.includes("task.progress");

  return (
    <JobProvider params={jp} data={q.data} refetch={refetch}>
      <div className="flex min-h-full flex-col">
        <div className="border-b border-[var(--ks-rule)] bg-[var(--ks-paper)] px-4 pb-0 pt-3 sm:px-6 sm:pt-4">
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[13px] text-[var(--ks-muted)] sm:mb-3">
            <Link
              href="/jobs"
              className="flex items-center gap-1 hover:text-[var(--ks-accent-ink)]"
            >
              <ChevronLeft className="size-4" /> {tr("Jobs")}
            </Link>
            <span className="text-[var(--ks-muted)]">/</span>
            <span className="num font-medium text-[var(--ks-ink-2)]">
              {p.code}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  window.open(`/print/fieldbrief/${id}`, "_blank", "noopener")
                }
                title="Open a printable field-coordination brief for the next two weeks"
              >
                <ClipboardList className="size-3.5" />
                <span className="hidden sm:inline">{tr("Field brief")}</span>
                <span className="sr-only sm:hidden">{tr("Field brief")}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                aria-pressed={pinned}
                disabled={
                  saving || (!pinned && prefs.home.pinnedJobIds.length >= 12)
                }
                title={
                  pinned
                    ? "Remove from pinned jobs"
                    : "Pin to menu (maximum 12)"
                }
                onClick={() =>
                  void update({
                    home: {
                      pinnedJobIds: pinned
                        ? prefs.home.pinnedJobIds.filter(j => j !== id)
                        : [...prefs.home.pinnedJobIds, id],
                    },
                  }).catch(e => toast.error(errMsg(e)))
                }
                aria-label={pinned ? "Unpin job" : "Pin job"}
              >
                {pinned ? (
                  <PinOff className="size-3.5 sm:hidden" />
                ) : (
                  <Pin className="size-3.5 sm:hidden" />
                )}
                <span className="hidden sm:inline">
                  {pinned ? "Unpin job" : "Pin job"}
                </span>
              </Button>
              {canReforecast && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={reforecast.isPending}
                  onClick={() => reforecast.mutate({ id })}
                  title="Recalculate schedule, projected finish and health from current progress"
                >
                  <RefreshCw
                    className={cn(
                      "size-3.5",
                      reforecast.isPending && "animate-spin"
                    )}
                  />{" "}
                  <span className="hidden sm:inline">Reforecast</span>
                  <span className="sr-only sm:hidden">Reforecast</span>
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="ks-display min-w-0 truncate text-[22px] leading-tight text-[var(--ks-ink)]">
              {p.name}
            </h1>
            <Pill tone={stateTone(p.state)} dot>
              {tr(
                PROJECT_STATES[p.state as keyof typeof PROJECT_STATES] ??
                  p.state
              )}
            </Pill>
            {p.projectType && (
              <span className="text-[13px] text-[var(--ks-muted)]">
                {p.projectType}
              </span>
            )}
          </div>
          {/* Job facts. The full block shows on Overview only; every other tab gets one line, so its own work
              (a schedule, a drawing log) starts higher on the screen. */}
          {tabKey !== "overview" ? (
            <div className="mb-2 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[var(--ks-muted)]">
              <ScheduleHealth value={p.scheduleHealth} />
              <span
                className={cn("num", late && "text-[var(--ks-red-strong)]")}
              >
                {late
                  ? tr("Finish {finish} › due {due}", {
                      finish: fmtDate(p.projectedFinish),
                      due: fmtDate(p.deadline),
                    })
                  : p.deadline
                    ? tr("Due {date}", { date: fmtDate(p.deadline) })
                    : ""}
              </span>
              <span className="max-md:hidden">PM {userName(p.managerId)}</span>
              {gc && (
                <span className="max-md:hidden">
                  GC {companyName(gc.companyId)}
                </span>
              )}
            </div>
          ) : (
            // Wraps to rows instead of scrolling sideways or cutting names short ("McCarthy Con…").
            <div className="title-block mb-4 mt-4 grid-cols-2 gap-px overflow-hidden bg-[var(--ks-rule-soft)] sm:grid-cols-4 min-[1800px]:grid-cols-8 [&>*]:border-r-0 [&>*]:bg-[var(--ks-paper)]">
              <Cell label="Job no.">
                <span className="num">{p.code}</span>
              </Cell>
              <Cell label="Project manager">{userName(p.managerId)}</Cell>
              <Cell label="General contractor">
                {gc ? companyName(gc.companyId) : "—"}
              </Cell>
              <Cell label="Fabricator">
                {fab ? companyName(fab.companyId) : "—"}
              </Cell>
              <Cell label="Tons erected">
                <span className="num">
                  {fmtTons(tons.erected)}
                  <span className="text-[var(--ks-muted)]">
                    {" "}
                    / {fmtTons(p.totalTons || tons.planned)}
                  </span>
                </span>
              </Cell>
              <Cell label="Schedule">
                <ScheduleHealth value={p.scheduleHealth} />
              </Cell>
              <Cell label="Cost">
                {canFinancials ? (
                  <CostHealth value={p.costHealth} />
                ) : (
                  <span className="text-[var(--ks-muted)]">Restricted</span>
                )}
              </Cell>
              <Cell label={late ? "Projected finish vs deadline" : "Deadline"}>
                <span
                  className={cn("num", late && "text-[var(--ks-red-strong)]")}
                >
                  {late
                    ? `${fmtDate(p.projectedFinish)} › ${fmtDate(p.deadline)}`
                    : fmtDate(p.deadline)}
                </span>
              </Cell>
            </div>
          )}
          <WatchItems projectId={id} />
          <ScrollTabs
            activeKey={active.key}
            className="-mb-px"
            trail={
              moreGroups.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex shrink-0 items-center gap-1 whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-[13.5px] font-medium text-[var(--ks-muted)] transition-colors hover:text-[var(--ks-ink)] data-[state=open]:text-[var(--ks-ink)]"
                    >
                      {tr("More")}{" "}
                      <ChevronDown className="size-3.5" aria-hidden />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    {moreGroups.map((g, i) => (
                      <DropdownMenuGroup key={tr(g.label)}>
                        {i > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuLabel className="text-xs text-[var(--ks-muted)]">
                          {tr(g.label)}
                        </DropdownMenuLabel>
                        {g.tabs.map(t => (
                          <DropdownMenuItem
                            key={t.key}
                            onSelect={() => navigate(tabHref(t.key))}
                            className={cn(
                              active.key === t.key && "font-semibold"
                            )}
                          >
                            {tr(t.label)}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )
            }
            lead={
              /* Every section in one native picker: the fastest way to a tab that is off screen. */
              <label
                className="relative mr-1 flex shrink-0 items-center self-center rounded-md border border-[var(--ks-rule)] p-2 text-[var(--ks-ink)] md:hidden"
                title="All sections"
              >
                <LayoutGrid className="size-4" aria-hidden />
                <span className="sr-only">Go to section</span>
                <select
                  aria-label={tr("Go to section")}
                  className="absolute inset-0 cursor-pointer opacity-0"
                  value={active.key}
                  onChange={e =>
                    navigate(
                      e.target.value === "overview"
                        ? `/jobs/${id}`
                        : `/jobs/${id}/${e.target.value}`
                    )
                  }
                >
                  {tabs.map(t => (
                    <option key={t.key} value={t.key}>
                      {tr(t.label)}
                      {t.key === "tasks" && counts.delayed > 0
                        ? ` (${counts.delayed} delayed)`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            }
          >
            {rowTabs.map(t => (
              <Link
                key={t.key}
                data-active={active.key === t.key}
                href={tabHref(t.key)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13.5px] font-medium transition-colors",
                  active.key === t.key
                    ? "border-[var(--ks-accent-ink)] text-[var(--ks-ink)]"
                    : "border-transparent text-[var(--ks-muted)] hover:text-[var(--ks-ink)]"
                )}
              >
                {tr(t.label)}
                {t.key === "tasks" && counts.delayed > 0 && (
                  <span className="num rounded-full bg-[var(--ks-red-soft)] px-1.5 text-xs font-semibold leading-[18px] text-[var(--ks-red-strong)]">
                    {counts.delayed}
                  </span>
                )}
              </Link>
            ))}
          </ScrollTabs>
        </div>
        <div className="min-h-0 flex-1">
          <Suspense fallback={<Loading />}>
            <Active />
          </Suspense>
        </div>
      </div>
    </JobProvider>
  );
}

function Cell({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col justify-start">
      <div className="label-caps">{label}</div>
      <div className="mt-1 text-[14px] font-medium leading-snug text-[var(--ks-ink)] [overflow-wrap:anywhere]">
        {children}
      </div>
    </div>
  );
}
