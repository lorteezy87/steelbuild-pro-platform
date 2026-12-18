import { Link } from "wouter";
import { useT } from "@/lib/i18n";
import { LanguageToggle } from "@/components/ks/LanguageToggle";
import {
  ClipboardList,
  HardHat,
  MessageSquareText,
  ShieldAlert,
  Truck,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Pill, ProgressBar } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtPct, fmtTons } from "@/lib/format";
import { type RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";

type Job = RouterOutputs["field"]["today"]["jobs"][number];

const NEW_LOG: Record<string, { label: string; icon: React.ReactNode }> = {
  rfi: { label: "RFI", icon: <MessageSquareText className="size-4" /> },
  safety: { label: "Safety", icon: <ShieldAlert className="size-4" /> },
  punch: { label: "Punch", icon: <ClipboardList className="size-4" /> },
};

/**
 * Pattern 4, Dashboard / Overview: today on the foreman's jobs. Read-only; every button leaves to the
 * screen where the work is done (daily report, receiving, log item).
 */
export default function FieldToday() {
  const t = useT();
  const q = trpc.field.today.useQuery(undefined, { refetchInterval: 300_000 });
  return (
    <>
      <PageHeader
        eyebrow={t("Field")}
        title={t("Today")}
        subtitle={
          q.data
            ? `${fmtDate(q.data.today)} · ${t("your daily report, loads coming in, sequences being set and open field items.")}`
            : t(
                "Your daily report, loads coming in, sequences being set and open field items."
              )
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <LanguageToggle />
            <Button size="sm" variant="outline" asChild>
              <Link href="/">{t("Office portfolio")}</Link>
            </Button>
          </div>
        }
      />
      <div className="space-y-6 p-4 sm:p-6">
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !q.data?.jobs.length ? (
          <Panel>
            <EmptyState
              icon={<HardHat className="size-6" />}
              title={t("No active jobs assigned to you")}
              body={t(
                "Ask your PM to add you to the job you are running. Until then, Jobs lists what you can see."
              )}
              action={
                <Button size="sm" asChild>
                  <Link href="/jobs">{t("Open jobs")}</Link>
                </Button>
              }
            />
          </Panel>
        ) : (
          <>
            {q.data.certs.length > 0 && <CertsDue certs={q.data.certs} />}
            {q.data.jobs.map(job => (
              <JobToday key={job.id} job={job} />
            ))}
          </>
        )}
      </div>
    </>
  );
}

function JobToday({ job }: { job: Job }) {
  const t = useT();
  const base = `/jobs/${job.id}`;
  const late = job.loads.filter(l => l.late).length;
  const openLogs = job.logs.reduce((s, l) => s + l.open, 0);
  const overdueLogs = job.logs.reduce((s, l) => s + l.overdue, 0);
  const report = job.report;
  return (
    <section className="space-y-3" aria-labelledby={`job-${job.id}`}>
      <h2 id={`job-${job.id}`} className="ks-section-title">
        <Link href={base} className="hover:underline">
          {job.code ? `${job.code} · ` : ""}
          {job.name}
        </Link>
      </h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <SafetyKpi job={job} />
        <Kpi
          label={t("Daily report")}
          tone={
            !report
              ? "amber"
              : report.status === "rejected"
                ? "red"
                : report.status === "draft"
                  ? "amber"
                  : "green"
          }
          value={
            !report
              ? t("Not started")
              : report.status === "rejected"
                ? t("Returned")
                : t(report.status[0].toUpperCase() + report.status.slice(1))
          }
          sub={
            job.canReport && (
              <Link
                className="text-[var(--ks-accent-ink)] underline"
                href={
                  report ? `${base}/daily/${report.id}` : `${base}/daily/new`
                }
              >
                {report
                  ? report.status === "draft" || report.status === "rejected"
                    ? t("Finish today's report")
                    : t("Open report")
                  : t("Start today's report")}
              </Link>
            )
          }
        />
        <Kpi
          label={t("Loads in the next 2 days")}
          tone={late ? "red" : job.loads.length ? "amber" : "gray"}
          value={job.loads.length}
          sub={late ? t("{n} late", { n: late }) : undefined}
        />
        <Kpi
          label={t("Sequences in progress")}
          value={job.sequences.length}
          tone="gray"
        />
        <Kpi
          label={t("Open field items")}
          tone={overdueLogs ? "red" : "gray"}
          value={openLogs}
          sub={overdueLogs ? t("{n} past due", { n: overdueLogs }) : undefined}
        />
      </div>
      {job.canLog && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(NEW_LOG).map(([key, v]) => (
            <Button key={key} size="sm" variant="outline" asChild>
              <Link href={`${base}/logs/${key}?new=1`}>
                {v.icon}
                {t("New {label}", { label: t(v.label) })}
              </Link>
            </Button>
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title={t("Loads coming in")}
          actions={
            <Link
              className="text-xs text-[var(--ks-accent-ink)] underline"
              href={`${base}/deliveries`}
            >
              {t("All loads")}
            </Link>
          }
        >
          {job.loads.length ? (
            <ul className="divide-y divide-[var(--ks-rule)]">
              {job.loads.map(l => (
                <li key={l.id}>
                  <Link
                    href={`${base}/deliveries/${l.id}`}
                    className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-[var(--ks-bone)]"
                  >
                    <Truck className="size-4 shrink-0 text-[var(--ks-muted)]" />
                    <span className="min-w-0 flex-1">
                      {t("Load {n}", { n: l.loadNumber })}
                      <span className="block text-xs text-[var(--ks-muted)]">
                        {t("{n} pcs", { n: l.pieces })} · {fmtTons(l.tons)} ·{" "}
                        {l.status === "shipped" ? t("Shipped") : t("Scheduled")}
                      </span>
                    </span>
                    {l.late ? (
                      <Pill tone="red">
                        {t("Late")} · {fmtDate(l.due)}
                      </Pill>
                    ) : (
                      <span className="num text-xs">{fmtDate(l.due)}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-[var(--ks-muted)]">
              {t("No loads due in the next 2 days.")}
            </p>
          )}
        </Panel>
        <Panel
          title={t("Sequences in progress")}
          actions={
            <Link
              className="text-xs text-[var(--ks-accent-ink)] underline"
              href={`${base}/schedule`}
            >
              {t("Schedule")}
            </Link>
          }
        >
          {job.sequences.length ? (
            <ul className="divide-y divide-[var(--ks-rule)]">
              {job.sequences.map(s => (
                <li key={s.id} className="space-y-1 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">
                      {s.wbs} · {s.name}
                    </span>
                    <span className="num text-xs">
                      {fmtPct(s.percentComplete)}
                    </span>
                  </div>
                  <ProgressBar value={s.percentComplete} />
                  <div className="text-xs text-[var(--ks-muted)]">
                    {t("Finish {date}", { date: fmtDate(s.finishDate) })}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-[var(--ks-muted)]">
              {t("No sequences scheduled for today.")}
            </p>
          )}
        </Panel>
        <Panel title={t("Open field items")}>
          <ul className="divide-y divide-[var(--ks-rule)]">
            {job.logs.map(l => (
              <li key={l.key}>
                <Link
                  href={`${base}/logs/${l.key}`}
                  className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 hover:bg-[var(--ks-bone)]"
                >
                  <span>{t(l.name)}</span>
                  <span className="num text-xs">
                    {t("{n} open", { n: l.open })}
                    {l.overdue ? (
                      <span className="ml-2 text-[var(--ks-red-strong)]">
                        {t("{n} past due", { n: l.overdue })}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t("Assigned to you")}>
          {job.mine.length ? (
            <ul className="divide-y divide-[var(--ks-rule)]">
              {job.mine.map(i => (
                <li key={i.id}>
                  <Link
                    href={`${base}/logs/${i.appKey}/${i.id}`}
                    className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-[var(--ks-bone)]"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span className="num mr-2 text-xs">{i.label}</span>
                      {i.title}
                    </span>
                    <span
                      className={`text-xs ${i.overdue ? "text-[var(--ks-red-strong)]" : "text-[var(--ks-muted)]"}`}
                    >
                      {t(i.state)}
                      {i.dueDate ? ` · ${fmtDate(i.dueDate)}` : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-[var(--ks-muted)]">
              {t("Nothing assigned to you on this job.")}
            </p>
          )}
        </Panel>
      </div>
    </section>
  );
}

/** Today's JHA and toolbox talk on this job: not started, waiting on sign-in, or done. */
function SafetyKpi({ job }: { job: Job }) {
  const t = useT();
  const base = `/jobs/${job.id}/safety`;
  const jha = job.safety.find(f => f.kind === "jha");
  const talk = job.safety.find(f => f.kind === "toolbox");
  const done = !!jha && jha.status === "done";
  return (
    <Kpi
      label={t("Today's JHA")}
      tone={done ? "green" : "amber"}
      value={!jha ? t("Not started") : done ? t("Done") : t("Draft")}
      sub={
        <span className="flex flex-col gap-0.5">
          {job.canReport && (
            <Link
              className="text-[var(--ks-accent-ink)] underline"
              href={jha ? `${base}/${jha.id}` : `${base}/new-jha`}
            >
              {!jha
                ? t("Start today's JHA")
                : done
                  ? t("Open JHA")
                  : t("Sign the crew in ({n})", { n: jha.signed })}
            </Link>
          )}
          {job.canReport && (
            <Link
              className="text-[var(--ks-accent-ink)] underline"
              href={talk ? `${base}/${talk.id}` : `${base}/new-toolbox`}
            >
              {talk ? t("Toolbox talk") : t("Hold a toolbox talk")}
            </Link>
          )}
        </span>
      }
    />
  );
}

type Cert = RouterOutputs["field"]["today"]["certs"][number];
/** Expired and soon-expiring cards of the crews on these jobs. */
function CertsDue({ certs }: { certs: Cert[] }) {
  const t = useT();
  return (
    <Panel title={t("Certifications to renew")}>
      <ul className="divide-y divide-[var(--ks-rule)]">
        {certs.slice(0, 8).map(c => (
          <li
            key={c.id}
            className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2"
          >
            <span className="font-medium">{c.userName}</span>
            <span>{t(c.label)}</span>
            <Pill tone={c.status === "expired" ? "red" : "amber"}>
              {c.status === "expired"
                ? t("Expired {date}", { date: fmtDate(c.expiresOn) })
                : t("Expires {date}", { date: fmtDate(c.expiresOn) })}
            </Pill>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
