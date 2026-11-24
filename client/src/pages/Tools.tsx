import { useState } from "react";
import { Link } from "wouter";
import {
  Calculator,
  Weight,
  Construction,
  FolderOpen,
  ArrowUpRight,
} from "lucide-react";
import { PageHeader, Panel, ErrorState } from "@/components/ks/Layout";
import { trpc } from "@/lib/trpc";
import { toolInputClass } from "@/features/tools/toolState";
export default function ToolsPage() {
  const [job, setJob] = useState("");
  const jobs = trpc.projects.list.useQuery({});
  const cards = [
    {
      title: "Feet-inch calculator",
      href: "/tools/calculator",
      Icon: Calculator,
      body: "Construction arithmetic, fraction precision, conversions, and right-triangle / slope math.",
    },
    {
      title: "Steel weight calculator",
      href: "/tools/weight",
      Icon: Weight,
      body: "Steel line items, nominal weights, connection allowance, and lift-load handoff.",
    },
    {
      title: "Lift planner",
      href: "/tools/lift-planner",
      Icon: Construction,
      body: "Scratch planning on this device. Position the crane and load, then check the actual chart and clearances.",
    },
  ];
  return (
    <div className="min-h-full text-[var(--ks-ink)]">
      <PageHeader
        eyebrow="Field reference"
        title="Tools"
        subtitle="Practical calculations for steel erection. Keep your current screen open with Quick tools in the top bar."
      />
      <div className="space-y-5 p-4 sm:p-6">
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
          {cards.map(({ title, href, Icon, body }) => (
            <Link
              key={href}
              href={href}
              className="ks-panel group flex min-h-48 flex-col gap-4 p-5 transition-colors hover:bg-[var(--ks-selection)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
            >
              <div className="flex items-center justify-between">
                <Icon className="size-7 text-[var(--ks-accent)]" />
                <ArrowUpRight className="size-5 text-[var(--ks-muted)]" />
              </div>
              <div>
                <h2 className="ks-section-title text-lg">{title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ks-muted)]">
                  {body}
                </p>
              </div>
            </Link>
          ))}
          <Panel
            title={
              <span className="flex items-center gap-2">
                <FolderOpen className="size-5 text-[var(--ks-accent)]" />
                Lift plans on a job
              </span>
            }
            bodyClassName="p-5 space-y-3"
          >
            <p className="text-sm text-[var(--ks-muted)]">
              Open saved lift plans for a job you can access.
            </p>
            <label className="block text-sm">
              Job
              <select
                className={`${toolInputClass} mt-1`}
                value={job}
                disabled={jobs.isLoading || !!jobs.error}
                onChange={e => setJob(e.target.value)}
              >
                <option value="">
                  {jobs.isLoading ? "Loading jobs…" : "Select a job"}
                </option>
                {(jobs.data ?? []).map(j => (
                  <option key={j.id} value={j.id}>
                    {j.code} · {j.name}
                  </option>
                ))}
              </select>
            </label>
            {jobs.error && <ErrorState error={jobs.error} className="m-0" />}
            {!jobs.isLoading && !jobs.error && !jobs.data?.length && (
              <p className="text-sm text-[var(--ks-muted)]">
                No accessible jobs.
              </p>
            )}
            {job ? (
              <Link
                href={`/jobs/${job}/lifts`}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md bg-[var(--ks-accent-ink)] px-4 font-medium text-primary-foreground"
              >
                Open job lift plans
                <ArrowUpRight className="size-4" />
              </Link>
            ) : (
              <p className="text-xs text-[var(--ks-muted)]">
                Select a job to open its lift plans.
              </p>
            )}
          </Panel>
        </div>
        <p className="text-sm text-[var(--ks-muted)]">
          Optional tools: hide the menu item and Quick tools button in{" "}
          <Link href="/settings" className="underline underline-offset-4">
            Settings → Menu
          </Link>
          . Calculator entries stay on this device; they do not edit job data.
        </p>
      </div>
    </div>
  );
}
