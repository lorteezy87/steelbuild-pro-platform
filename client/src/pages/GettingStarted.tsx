import { useState } from "react";
import { Link } from "wouter";
import { BillingNote } from "@/components/shell/BillingNote";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ks/Controls";
import { Input } from "@/components/ui/input";
import { Panel, PageHeader, Loading, ErrorState } from "@/components/ks/Layout";
import { JobFormDrawer } from "@/features/jobs/JobFormDrawer";
import Invitations from "@/features/onboarding/Invitations";

export default function GettingStarted() {
  const { isAdmin } = useRefData();
  return (
    <div>
      <PageHeader
        eyebrow="Your workspace"
        title="Getting started"
        subtitle="A clear path from company setup to your first approved field report. Return here whenever you need."
      />
      <div className="space-y-5 p-4 md:p-6">
        {isAdmin && <ExampleJob />}
        {isAdmin ? <CompanySetup /> : <TeamGuide />}
        <Panel title="Billing" bodyClassName="p-4">
          <BillingNote />
        </Panel>
      </div>
    </div>
  );
}
/** A removable job to look around in before entering real work (server/services/exampleJob.ts). */
function ExampleJob() {
  const q = trpc.onboarding.exampleJob.useQuery();
  const utils = trpc.useUtils();
  const refresh = () => utils.invalidate();
  const load = trpc.onboarding.loadExampleJob.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success("Example job added");
    },
    onError: e => toast.error(e.message),
  });
  const remove = trpc.onboarding.removeExampleJob.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success("Example job removed");
    },
    onError: e => toast.error(e.message),
  });
  if (!q.data) return null;
  const id = q.data.projectId;
  return (
    <Panel title="Look around first" bodyClassName="space-y-3 p-4">
      {id === null ? (
        <>
          <p className="text-sm text-muted-foreground">
            Add one example job with a schedule, three sequences and their
            loads, so the schedule, look-ahead and deliveries have something in
            them. It adds no people and no hours, and you can remove it here at
            any time.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={load.isPending}
            onClick={() => load.mutate()}
          >
            {load.isPending ? "Adding…" : "Add the example job"}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            The example job is in your workspace. Nothing in it is real. Remove
            it before you approve a daily report on it: a job with approved
            reports is kept as a record and can no longer be deleted.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              className="text-sm font-medium underline"
              href={`/jobs/${id}`}
            >
              Open the example job
            </Link>
            <ConfirmButton
              title="Remove the example job?"
              body="This deletes the example job, its schedule and its loads, and the two example companies. Your own jobs are not touched."
              confirmLabel="Remove example job"
              destructive
              disabled={remove.isPending}
              onConfirm={() => remove.mutate()}
            >
              Remove the example job
            </ConfirmButton>
          </div>
        </>
      )}
    </Panel>
  );
}
function CompanySetup() {
  const q = trpc.onboarding.status.useQuery();
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return null;
  return (
    <SetupForm
      initial={q.data.profile}
      checklist={q.data.checklist}
      firstProjectId={q.data.firstProjectId}
      invitationsEnabled={q.data.invitationsEnabled}
    />
  );
}
function SetupForm({
  initial,
  checklist,
  firstProjectId,
  invitationsEnabled,
}: {
  initial: { name: string; timezone: string };
  checklist: {
    profile: boolean;
    project: boolean;
    team: boolean;
    dailyReport: boolean;
  };
  firstProjectId: number | null;
  invitationsEnabled: boolean;
}) {
  const [name, setName] = useState(initial.name);
  const [timezone, setTimezone] = useState(initial.timezone);
  const [creating, setCreating] = useState(false);
  const utils = trpc.useUtils();
  const save = trpc.onboarding.saveProfile.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.onboarding.status.invalidate(),
        utils.ref.all.invalidate(),
      ]);
      toast.success("Company setup saved");
    },
    onError: e => toast.error(e.message),
  });
  const steps = [
    ["Company details", checklist.profile],
    ["First job", checklist.project],
    ["Team access", checklist.team],
    ["First approved daily report", checklist.dailyReport],
  ] as const;
  return (
    <>
      <Panel title="Your setup progress" bodyClassName="p-4">
        <ol className="grid gap-3 sm:grid-cols-2">
          {steps.map(([label, done], i) => (
            <li key={label} className="rounded-md border p-3">
              <span className="text-sm font-medium">
                {i + 1}. {label}
              </span>
              <span className="ml-2 text-xs text-muted-foreground">
                {done ? "Complete" : "To do"}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted-foreground">
          Progress saves as you work. You can keep using your workspace at any
          time.
        </p>
      </Panel>
      <Panel title="1. Confirm your company" bodyClassName="space-y-4 p-4">
        <form
          className="space-y-4"
          onSubmit={e => {
            e.preventDefault();
            save.mutate({ name: name.trim(), timezone: timezone.trim() });
          }}
        >
          <label className="block text-sm font-medium">
            Company name
            <Input
              required
              value={name}
              onChange={e => setName(e.target.value)}
              className="mt-1"
            />
          </label>
          <label className="block text-sm font-medium">
            Company timezone
            <Input
              required
              value={timezone}
              onChange={e => setTimezone(e.target.value)}
              placeholder="America/Phoenix"
              className="mt-1"
            />
          </label>
          <p className="text-sm text-muted-foreground">
            Use a timezone such as America/Phoenix or America/New_York for
            company dates.
          </p>
          <Button
            disabled={save.isPending || !name.trim() || !timezone.trim()}
            type="submit"
          >
            {save.isPending ? "Saving…" : "Save company details"}
          </Button>
          <Link className="ml-4 text-sm underline" href="/admin/company">
            Logo and company contact details
          </Link>
        </form>
      </Panel>
      <Panel title="2. Create your first job" bodyClassName="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">
          Give the job a number and name, then set its dates and site details.
          You can add the remaining details later.
        </p>
        <Button onClick={() => setCreating(true)}>
          {checklist.project ? "Create another job" : "Create first job"}
        </Button>
        {firstProjectId && (
          <Link
            className="ml-4 text-sm underline"
            href={`/jobs/${firstProjectId}`}
          >
            Open first job
          </Link>
        )}
      </Panel>
      <Panel title="3. Bring your team in" bodyClassName="p-4">
        {invitationsEnabled ? (
          <Invitations />
        ) : (
          <p className="text-sm text-muted-foreground">
            Team invitations are available in your hosted company workspace. For
            this local workspace, manage staff in{" "}
            <Link href="/admin/users" className="underline">
              People
            </Link>
            .
          </p>
        )}
      </Panel>
      <Panel
        title="4. Complete your first daily report"
        bodyClassName="space-y-3 p-4"
      >
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>Foreman: open the job’s Daily Reports and choose New report.</li>
          <li>
            Record the crew, hours, equipment and today’s work, then submit the
            report.
          </li>
          <li>
            Reviewer: open the submitted report, check the entries and approve
            it to post the work.
          </li>
        </ol>
        {firstProjectId ? (
          <Link
            className="inline-block text-sm font-medium underline"
            href={`/jobs/${firstProjectId}/daily`}
          >
            Open daily reports
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">
            Create a job first to start a report.
          </p>
        )}
      </Panel>
      {creating && (
        <JobFormDrawer
          onClose={() => setCreating(false)}
          onSaved={() => void utils.onboarding.status.invalidate()}
        />
      )}
    </>
  );
}
function TeamGuide() {
  const q = trpc.projects.list.useQuery({});
  return (
    <>
      <Panel title="Your next steps" bodyClassName="space-y-3 p-4">
        <p className="text-sm">
          Your administrator has chosen which jobs and actions you can access.
        </p>
        <p className="text-sm">
          <strong>Foremen:</strong> open your job, create a daily report, record
          the crew and work, then submit it.
        </p>
        <p className="text-sm">
          <strong>Reviewers:</strong> open your job’s Daily Reports, review
          submitted entries and approve or return them for correction.
        </p>
        <Link href="/my-work" className="inline-block text-sm underline">
          Open My Work
        </Link>
      </Panel>
      <Panel title="Your jobs" bodyClassName="space-y-3 p-4">
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !q.data?.length ? (
          <p className="text-sm text-muted-foreground">
            No jobs are assigned yet. Ask your company administrator to confirm
            your job access.
          </p>
        ) : (
          q.data.map(job => (
            <div
              key={job.id}
              className="flex flex-wrap justify-between gap-2 border-b pb-2"
            >
              <Link href={`/jobs/${job.id}`} className="font-medium">
                {job.code} · {job.name}
              </Link>
              <Link
                className="text-sm underline"
                href={`/jobs/${job.id}/daily`}
              >
                Daily reports for {job.code}
              </Link>
            </div>
          ))
        )}
      </Panel>
    </>
  );
}
