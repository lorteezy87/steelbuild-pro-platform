import { Link } from "wouter";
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
  const q = trpc.field.today.useQuery(undefined, { refetchInterval: 300_000 });
  return (
    <>
      <PageHeader
        eyebrow="Field"
        title="Today"
        subtitle={
          q.data
            ? `${fmtDate(q.data.today)} · your daily report, loads coming in, sequences being set and open field items.`
            : "Your daily report, loads coming in, sequences being set and open field items."
        }
        actions={
          <Button size="sm" variant="outline" asChild>
            <Link href="/">Office portfolio</Link>
          </Button>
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
              title="No active jobs assigned to you"
              body="Ask your PM to add you to the job you are running. Until then, Jobs lists what you can see."
              action={
                <Button size="sm" asChild>
                  <Link href="/jobs">Open jobs</Link>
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
          label="Daily report"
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
              ? "Not started"
              : report.status === "rejected"
                ? "Returned"
                : report.status[0].toUpperCase() + report.status.slice(1)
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
                    ? "Finish today's report"
                    : "Open report"
                  : "Start today's report"}
              </Link>
            )
          }
        />
        <Kpi
          label="Loads in the next 2 days"
          tone={late ? "red" : job.loads.length ? "amber" : "gray"}
          value={job.loads.length}
          sub={late ? `${late} late` : undefined}
        />
        <Kpi
          label="Sequences in progress"
          value={job.sequences.length}
          tone="gray"
        />
        <Kpi
          label="Open field items"
          tone={overdueLogs ? "red" : "gray"}
          value={openLogs}
          sub={overdueLogs ? `${overdueLogs} past due` : undefined}
        />
      </div>
      {job.canLog && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(NEW_LOG).map(([key, v]) => (
            <Button key={key} size="sm" variant="outline" asChild>
              <Link href={`${base}/logs/${key}?new=1`}>
                {v.icon}
                New {v.label}
              </Link>
            </Button>
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title="Loads coming in"
          actions={
            <Link
              className="text-xs text-[var(--ks-accent-ink)] underline"
              href={`${base}/deliveries`}
            >
              All loads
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
                      Load {l.loadNumber}
                      <span className="block text-xs text-[var(--ks-muted)]">
                        {l.pieces} pcs · {fmtTons(l.tons)} ·{" "}
                        {l.status === "shipped" ? "Shipped" : "Scheduled"}
                      </span>
                    </span>
                    {l.late ? (
                      <Pill tone="red">Late · {fmtDate(l.due)}</Pill>
                    ) : (
                      <span className="num text-xs">{fmtDate(l.due)}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-[var(--ks-muted)]">
              No loads due in the next 2 days.
            </p>
          )}
        </Panel>
        <Panel
          title="Sequences in progress"
          actions={
            <Link
              className="text-xs text-[var(--ks-accent-ink)] underline"
              href={`${base}/schedule`}
            >
              Schedule
            </Link>
          }
        >
          {job.sequences.length ? (
            <ul className="divide-y divide-[var(--ks-rule)]">
              {job.sequences.map(t => (
                <li key={t.id} className="space-y-1 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">
                      {t.wbs} · {t.name}
                    </span>
                    <span className="num text-xs">
                      {fmtPct(t.percentComplete)}
                    </span>
                  </div>
                  <ProgressBar value={t.percentComplete} />
                  <div className="text-xs text-[var(--ks-muted)]">
                    Finish {fmtDate(t.finishDate)}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-[var(--ks-muted)]">
              No sequences scheduled for today.
            </p>
          )}
        </Panel>
        <Panel title="Open field items">
          <ul className="divide-y divide-[var(--ks-rule)]">
            {job.logs.map(l => (
              <li key={l.key}>
                <Link
                  href={`${base}/logs/${l.key}`}
                  className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 hover:bg-[var(--ks-bone)]"
                >
                  <span>{l.name}</span>
                  <span className="num text-xs">
                    {l.open} open
                    {l.overdue ? (
                      <span className="ml-2 text-[var(--ks-red-strong)]">
                        {l.overdue} past due
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Assigned to you">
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
                      {i.state}
                      {i.dueDate ? ` · ${fmtDate(i.dueDate)}` : ""}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-3 text-[var(--ks-muted)]">
              Nothing assigned to you on this job.
            </p>
          )}
        </Panel>
      </div>
    </section>
  );
}

/** Today's JHA and toolbox talk on this job: not started, waiting on sign-in, or done. */
function SafetyKpi({ job }: { job: Job }) {
  const base = `/jobs/${job.id}/safety`;
  const jha = job.safety.find(f => f.kind === "jha");
  const talk = job.safety.find(f => f.kind === "toolbox");
  const done = !!jha && jha.status === "done";
  return (
    <Kpi
      label="Today's JHA"
      tone={done ? "green" : "amber"}
      value={!jha ? "Not started" : done ? "Done" : "Draft"}
      sub={
        <span className="flex flex-col gap-0.5">
          {job.canReport && (
            <Link
              className="text-[var(--ks-accent-ink)] underline"
              href={jha ? `${base}/${jha.id}` : `${base}/new-jha`}
            >
              {!jha
                ? "Start today's JHA"
                : done
                  ? "Open JHA"
                  : `Sign the crew in (${jha.signed})`}
            </Link>
          )}
          {job.canReport && (
            <Link
              className="text-[var(--ks-accent-ink)] underline"
              href={talk ? `${base}/${talk.id}` : `${base}/new-toolbox`}
            >
              {talk ? "Toolbox talk" : "Hold a toolbox talk"}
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
  return (
    <Panel title="Certifications to renew">
      <ul className="divide-y divide-[var(--ks-rule)]">
        {certs.slice(0, 8).map(c => (
          <li
            key={c.id}
            className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2"
          >
            <span className="font-medium">{c.userName}</span>
            <span>{c.label}</span>
            <Pill tone={c.status === "expired" ? "red" : "amber"}>
              {c.status === "expired"
                ? `Expired ${fmtDate(c.expiresOn)}`
                : `Expires ${fmtDate(c.expiresOn)}`}
            </Pill>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
