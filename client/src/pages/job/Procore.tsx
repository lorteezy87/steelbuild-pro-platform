import { CardTable } from "@/components/ks/CardTable";
import { ConfirmButton, SimpleSelect } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Loading,
  Panel,
  TabStrip,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { useProcoreConnect } from "@/features/procore/ProcoreConnection";
import { errMsg, fmtAgo, fmtDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useJob } from "./JobContext";

const KINDS = [
  { key: "rfi", label: "RFIs" },
  { key: "submittal", label: "Submittals" },
  { key: "drawing", label: "Drawings" },
] as const;
type Kind = (typeof KINDS)[number]["key"];

/** Pick the Procore company and project this job reads from. Lists only what the person's Procore account can see. */
function LinkJob({ projectId }: { projectId: number }) {
  const utils = trpc.useUtils();
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [procoreProjectId, setProjectId] = useState<number | null>(null);
  const companies = trpc.procore.companies.useQuery(undefined, {
    retry: false,
  });
  const projects = trpc.procore.projects.useQuery(
    { companyId: companyId ?? 0 },
    { enabled: !!companyId, retry: false }
  );
  const link = trpc.procore.link.useMutation({
    onSuccess: async r => {
      await utils.procore.job.invalidate({ projectId });
      if (r.problems.length) toast.warning(r.problems.join(" · "));
      else toast.success("Linked. Records were read from Procore.");
    },
    onError: e => toast.error(errMsg(e)),
  });
  if (companies.isLoading) return <Loading label="Asking Procore…" />;
  if (companies.error) return <ErrorState error={companies.error} />;
  const only = companies.data?.length === 1 ? companies.data[0].id : null;
  const company = companyId ?? only;
  if (company && company !== companyId) setCompanyId(company);
  return (
    <div className="space-y-3 p-4">
      <p className="text-sm text-muted-foreground">
        Choose the Procore project for this job. Only projects your Procore
        account is on are listed.
      </p>
      <div className="grid max-w-xl gap-3 sm:grid-cols-2">
        <SimpleSelect
          value={company ? String(company) : null}
          onChange={v => {
            setCompanyId(v ? Number(v) : null);
            setProjectId(null);
          }}
          options={(companies.data ?? []).map(c => ({
            value: String(c.id),
            label: c.name,
          }))}
          placeholder="Procore company…"
        />
        <SimpleSelect
          value={procoreProjectId ? String(procoreProjectId) : null}
          onChange={v => setProjectId(v ? Number(v) : null)}
          options={(projects.data ?? []).map(p => ({
            value: String(p.id),
            label: p.name,
          }))}
          placeholder={
            projects.isLoading ? "Loading projects…" : "Procore project…"
          }
          disabled={!company || projects.isLoading}
        />
      </div>
      {projects.error && <ErrorState error={projects.error} className="m-0" />}
      <Button
        disabled={!company || !procoreProjectId || link.isPending}
        onClick={() =>
          company &&
          procoreProjectId &&
          link.mutate({ projectId, companyId: company, procoreProjectId })
        }
      >
        {link.isPending ? "Reading from Procore…" : "Link this job"}
      </Button>
    </div>
  );
}

export default function ProcorePage() {
  const { projectId, can } = useJob();
  const utils = trpc.useUtils();
  const status = trpc.procore.status.useQuery();
  const job = trpc.procore.job.useQuery({ projectId });
  const { connect, busy } = useProcoreConnect();
  const [kind, setKind] = useState<Kind>("rfi");
  const refresh = () => utils.procore.job.invalidate({ projectId });
  const sync = trpc.procore.sync.useMutation({
    onSuccess: async r => {
      await refresh();
      if (r.problems.length) toast.warning(r.problems.join(" · "));
      else toast.success("Up to date with Procore.");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const unlink = trpc.procore.unlink.useMutation({
    onSuccess: async () => {
      await refresh();
      toast.success("This job no longer reads from Procore.");
    },
    onError: e => toast.error(errMsg(e)),
  });
  if (job.isLoading || status.isLoading) return <Loading />;
  if (job.error) return <ErrorState error={job.error} />;
  const link = job.data?.link;
  const editable = can("project.edit");

  if (!link)
    return (
      <Panel title="Procore" className="m-4">
        {!status.data?.connected ? (
          <EmptyState
            title="Read this job's RFIs, submittals and drawings from Procore"
            body="Sign in with your own Procore account. You see only the projects Procore already lets you see, and nothing is written to Procore."
            action={
              <Button
                disabled={busy}
                onClick={() => void connect(`/jobs/${projectId}/procore`)}
              >
                Connect to Procore
              </Button>
            }
          />
        ) : editable ? (
          <LinkJob projectId={projectId} />
        ) : (
          <EmptyState
            title="This job is not linked to Procore"
            body="Someone who can edit the job can link it."
          />
        )}
      </Panel>
    );

  const rows = (job.data?.records ?? []).filter(r => r.kind === kind);
  const count = (k: Kind) =>
    (job.data?.records ?? []).filter(r => r.kind === k).length;
  return (
    <div className="space-y-3 p-4">
      <Panel
        title={`${link.procoreProjectName ?? "Procore project"}${link.procoreCompanyName ? ` · ${link.procoreCompanyName}` : ""}`}
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={sync.isPending}
              onClick={() => sync.mutate({ projectId })}
            >
              <RefreshCw
                className={sync.isPending ? "size-4 animate-spin" : "size-4"}
              />
              Refresh
            </Button>
            {editable && (
              <ConfirmButton
                title="Stop reading this job from Procore?"
                body="The RFIs, submittals and drawings copied from Procore are removed from this job. Nothing changes in Procore."
                confirmLabel="Unlink"
                destructive
                disabled={unlink.isPending}
                onConfirm={() => unlink.mutate({ projectId })}
              >
                Unlink
              </ConfirmButton>
            )}
          </>
        }
        bodyClassName="px-4 py-3 text-sm text-muted-foreground"
      >
        Read-only copy, through {link.linkedByName ?? "a team member"}'s Procore
        sign-in.{" "}
        {link.lastSyncAt
          ? `Last read ${fmtAgo(link.lastSyncAt)}.`
          : "Not read yet."}{" "}
        Open a record in Procore to answer or change it.
        {link.lastSyncError && (
          <div className="mt-2 text-[var(--ks-red-strong)]">
            Last refresh had a problem: {link.lastSyncError}
          </div>
        )}
      </Panel>
      <Panel bodyClassName="p-0">
        <TabStrip
          tabs={KINDS.map(k => ({
            key: k.key,
            label: k.label,
            badge: count(k.key) || undefined,
          }))}
          active={kind}
          onSelect={k => setKind(k as Kind)}
        />
        {rows.length === 0 ? (
          <EmptyState
            title={`No ${KINDS.find(k => k.key === kind)?.label.toLowerCase()} came back from Procore`}
            body="Either the project has none, or your Procore account cannot see that tool on this project."
          />
        ) : (
          <CardTable>
            <thead>
              <tr>
                <th>Title</th>
                <th>No.</th>
                {kind === "drawing" ? <th>Discipline</th> : <th>Status</th>}
                {kind !== "rfi" && <th>Rev</th>}
                {kind !== "drawing" && <th>Due</th>}
                {kind !== "drawing" && <th>Ball in court</th>}
                <th>Updated</th>
                <th>Open</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id}>
                  <td>{r.title ?? "—"}</td>
                  <td>{r.number ?? "—"}</td>
                  <td>
                    {(kind === "drawing" ? r.discipline : r.status) ?? "—"}
                  </td>
                  {kind !== "rfi" && <td>{r.revision ?? "—"}</td>}
                  {kind !== "drawing" && (
                    <td>{r.dueDate ? fmtDate(r.dueDate) : "—"}</td>
                  )}
                  {kind !== "drawing" && <td>{r.ballInCourt ?? "—"}</td>}
                  <td>{r.updatedAt ? fmtAgo(r.updatedAt) : "—"}</td>
                  <td>
                    {r.url ? (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--ks-accent)] underline"
                      >
                        Procore <ExternalLink className="size-3.5" />
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        )}
      </Panel>
    </div>
  );
}
