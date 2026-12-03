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
import { ImportLog } from "@/features/procore/ImportLog";
import {
  KIND_LABEL,
  RecordsTable,
  type ProcoreKindKey,
} from "@/features/procore/RecordsTable";
import { errMsg, fmtAgo } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useJob } from "./JobContext";

const LIVE_KINDS: ProcoreKindKey[] = ["rfi", "submittal", "drawing"];
const IMPORT_KINDS = ["rfi", "submittal"] as const;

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
        account is on are listed. A project is missing when that company's
        Procore administrator has not installed SteelBuild Pro.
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
  const [kind, setKind] = useState<ProcoreKindKey>("rfi");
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
  const clear = trpc.procore.clearImport.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  if (job.isLoading || status.isLoading) return <Loading />;
  if (job.error) return <ErrorState error={job.error} />;
  const link = job.data?.link;
  const records = job.data?.records ?? [];
  const editable = can("project.edit");
  const of = (k: ProcoreKindKey) => records.filter(r => r.kind === k);
  const tabs = (kinds: readonly ProcoreKindKey[]) =>
    kinds.map(k => ({
      key: k,
      label: KIND_LABEL[k],
      badge: of(k).length || undefined,
    }));

  if (link)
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
          Read-only copy, through {link.linkedByName ?? "a team member"}'s
          Procore sign-in.{" "}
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
            tabs={tabs(LIVE_KINDS)}
            active={kind}
            onSelect={k => setKind(k as ProcoreKindKey)}
          />
          <RecordsTable
            kind={kind}
            rows={of(kind)}
            live
            empty="Either the project has none, or your Procore account cannot see that tool on this project."
          />
        </Panel>
      </div>
    );

  const shown = kind === "drawing" ? "rfi" : kind;
  const importedAt = job.data?.imported?.[shown] ?? null;
  return (
    <div className="space-y-3 p-4">
      <Panel
        title="Import a log from Procore"
        bodyClassName="space-y-3 px-4 py-3"
      >
        <p className="text-sm text-muted-foreground">
          Works on any job, with no approval from the general contractor. In
          Procore, open the project's RFIs or Submittals tool, choose Export,
          and pick CSV or Excel. Import that file here. Import a newer export
          any time to replace it.
        </p>
        <TabStrip
          tabs={tabs(IMPORT_KINDS)}
          active={shown}
          onSelect={k => setKind(k as ProcoreKindKey)}
        />
        {editable && (
          <div className="flex flex-wrap items-start gap-3">
            <ImportLog
              key={shown}
              projectId={projectId}
              kind={shown}
              label={KIND_LABEL[shown]}
            />
            {of(shown).length > 0 && (
              <ConfirmButton
                title={`Remove the imported ${KIND_LABEL[shown].toLowerCase()}?`}
                body="They are removed from this job. Nothing changes in Procore."
                confirmLabel="Remove"
                destructive
                size="default"
                disabled={clear.isPending}
                onConfirm={() => clear.mutate({ projectId, kind: shown })}
              >
                Remove
              </ConfirmButton>
            )}
          </div>
        )}
        {importedAt && (
          <p className="text-sm text-muted-foreground">
            Imported {fmtAgo(importedAt)}. This is a copy as of that export, not
            a live view.
          </p>
        )}
        <RecordsTable
          kind={shown}
          rows={of(shown)}
          live={false}
          empty="Import the log exported from Procore to see it here."
        />
      </Panel>
      {status.data?.available && (
        <Panel title="Live connection" bodyClassName="p-0">
          {!status.data.connected ? (
            <EmptyState
              title="Read RFIs, submittals and drawings straight from Procore"
              body="Needs the general contractor's Procore administrator to install SteelBuild Pro in their company account first. Then sign in with your own Procore account; you see only the projects Procore already lets you see, and nothing is written to Procore."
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
      )}
    </div>
  );
}
