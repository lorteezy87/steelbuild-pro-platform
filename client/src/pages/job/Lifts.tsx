import { confirmAction } from "@/components/ks/confirmAction";
import { PRINT_TAB } from "@/lib/links";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  PageHeader,
  Panel,
  ErrorState,
  Loading,
  EmptyState,
} from "@/components/ks/Layout";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ConfirmButton } from "@/components/ks/Controls";
import { errMsg, fmtDateTime } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  defaultLiftPlanData,
  liftPlanDataSchema,
  MAX_LIFTS,
  type LiftPlanData,
  type LiftPlanStatus,
} from "@shared/lift";
import { issueBlockers } from "@shared/liftMath";
import LiftPlannerEditor from "@/features/lift/LiftPlannerEditor";
import { LiftStatus, SelectField, Text } from "@/features/lift/ui";
import {
  clearModelPieces,
  liftFromPieces,
  peekModelPieces,
  useLiftModel,
} from "@/features/lift/model";
import { useUnsaved } from "@/features/lift/useUnsaved";
import { useJob } from "./JobContext";
type Stored = RouterOutputs["lifts"]["get"];
function SavedLiftEditor({
  id,
  projectId,
  canEdit,
}: {
  id: number;
  projectId: number;
  canEdit: boolean;
}) {
  const q = trpc.lifts.get.useQuery({ id }),
    [baseline, setBaseline] = useState<Stored | null>(null),
    [data, setData] = useState<LiftPlanData | null>(null),
    [name, setName] = useState(""),
    [problem, setProblem] = useState(""),
    [issueOpen, setIssueOpen] = useState(false),
    utils = trpc.useUtils();
  const saveM = trpc.lifts.save.useMutation(),
    statusM = trpc.lifts.setStatus.useMutation();
  const adopt = useCallback((row: Stored) => {
    setBaseline(row);
    setData(row.data);
    setName(row.name);
    setProblem("");
  }, []);
  useEffect(() => {
    if (!baseline && q.data) adopt(q.data);
  }, [q.data, baseline, adopt]);
  const editable = canEdit && baseline?.status === "draft",
    dirty =
      !!baseline &&
      !!data &&
      (name !== baseline.name ||
        JSON.stringify(data) !== JSON.stringify(baseline.data));
  const busy = saveM.isPending || statusM.isPending;
  useUnsaved(dirty);
  const refresh = () => {
    void utils.lifts.list.invalidate({ projectId });
    void utils.lifts.get.invalidate({ id });
  };
  const reload = async () => {
    if (
      dirty &&
      !(await confirmAction({
        title: "Discard unsaved lift-plan edits?",
        body: "The edits since the last save are lost and the saved plan is loaded.",
        confirmLabel: "Discard edits",
      }))
    )
      return;
    const result = await q.refetch();
    if (result.data) adopt(result.data);
  };
  const save = useCallback(async () => {
    if (!baseline || !data || !editable || saveM.isPending || !dirty) return;
    const parsed = liftPlanDataSchema.safeParse(data);
    if (!parsed.success || !name.trim()) {
      setProblem(
        parsed.success
          ? "Enter a plan name."
          : parsed.error.issues
              .map(i => `${i.path.join(".")}: ${i.message}`)
              .join("\n")
      );
      return;
    }
    try {
      const saved = await saveM.mutateAsync({
        id,
        expectedVersion: baseline.version,
        name: name.trim(),
        data: parsed.data,
      });
      setBaseline({
        ...baseline,
        version: saved.version,
        name: name.trim(),
        data: parsed.data,
      });
      setData(parsed.data);
      setName(name.trim());
      setProblem("");
      void utils.lifts.list.invalidate({ projectId });
      void utils.lifts.get.invalidate({ id });
      toast.success("Lift plan saved.");
    } catch (e) {
      setProblem(errMsg(e));
    }
  }, [baseline, data, editable, dirty, id, name, projectId, saveM, utils]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [save]);
  const setStatus = async (status: LiftPlanStatus) => {
    if (!baseline || !canEdit || busy || dirty) return;
    try {
      const changed = await statusM.mutateAsync({
        id,
        expectedVersion: baseline.version,
        status,
      });
      setBaseline({ ...baseline, status, version: changed.version });
      setIssueOpen(false);
      setProblem("");
      refresh();
      const current = await q.refetch();
      if (current.data) adopt(current.data);
      toast.success(
        `Plan ${status === "draft" ? "reopened as draft" : status}.`
      );
    } catch (e) {
      setProblem(errMsg(e));
    }
  };
  if (q.isLoading || !baseline)
    return q.error ? (
      <ErrorState error={q.error} />
    ) : (
      <Loading label="Loading lift plan…" />
    );
  if (baseline.projectId !== projectId)
    return (
      <ErrorState
        error={{ message: "This lift plan belongs to another job." }}
      />
    );
  if (!data)
    return (
      <ErrorState
        error={{
          message:
            baseline.dataError ??
            "Stored plan cannot be read. It has not been replaced.",
        }}
      />
    );
  const blockers = issueBlockers(data);
  return (
    <div>
      <PageHeader
        eyebrow={`Lift plan · version ${baseline.version}`}
        title={baseline.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-3">
            <LiftStatus level={baseline.status} />
            <span>{dirty ? "Unsaved changes" : "Saved"}</span>
            <span>
              Updated {fmtDateTime(baseline.updatedAt)} by{" "}
              {baseline.updatedByName ?? "—"}
            </span>
          </span>
        }
        actions={
          <>
            <Button asChild variant="outline" className="min-h-12">
              <Link href={`/jobs/${projectId}/lifts`}>All plans</Link>
            </Button>
            <Button asChild variant="outline" className="min-h-12">
              <a href={`/print/lift/${id}`} target={PRINT_TAB}>
                Print / PDF
              </a>
            </Button>
            {editable && (
              <>
                <Button
                  className="min-h-12"
                  disabled={!dirty || busy}
                  onClick={() => void save()}
                >
                  {saveM.isPending ? "Saving…" : "Save"}
                </Button>
                <Button
                  className="min-h-12"
                  variant="outline"
                  disabled={busy || dirty}
                  title={
                    dirty ? "Save before issuing" : "Review issue blockers"
                  }
                  onClick={() => setIssueOpen(true)}
                >
                  Issue…
                </Button>
              </>
            )}
            {canEdit && baseline.status !== "draft" && (
              <ConfirmButton
                size="lg"
                disabled={busy || dirty}
                title="Reopen this plan as a draft?"
                body="The issued sign-off is cleared. Review and issue again after changes."
                onConfirm={() => void setStatus("draft")}
              >
                Reopen as draft
              </ConfirmButton>
            )}
            {canEdit && baseline.status !== "void" && (
              <ConfirmButton
                size="lg"
                disabled={busy || dirty}
                title="Void this lift plan?"
                body="Voided plans remain in the job record and are read-only."
                onConfirm={() => void setStatus("void")}
              >
                Void
              </ConfirmButton>
            )}
          </>
        }
      />
      <div className="space-y-4 p-3 sm:p-6">
        {problem && (
          <div
            role="alert"
            className="whitespace-pre-wrap border border-[var(--ks-red)] bg-[var(--ks-red-soft)] p-3 text-sm text-[var(--ks-red)]"
          >
            {problem}
            <Button
              className="ml-3 min-h-12"
              variant="outline"
              onClick={() => void reload()}
            >
              Reload latest
            </Button>
          </div>
        )}
        <fieldset disabled={!editable || busy}>
          <Text
            label="Plan name"
            value={name}
            onChange={v => {
              if (editable && !busy) setName(v);
            }}
          />
        </fieldset>
        <p className="text-xs text-[var(--ks-muted)]">
          {editable
            ? "Explicit Save · Ctrl/Cmd+S · stale versions are rejected. "
            : "Issued / void plans and view-only access are read-only. "}
          Stored/input units: feet and pounds; readouts follow your preferences.
          Print uses the last saved version
          {dirty ? " — save first to print these changes" : ""}.
        </p>
        <LiftPlannerEditor
          value={data}
          onChange={setData}
          jobId={projectId}
          readOnly={!editable || busy}
        />
      </div>
      <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto bg-[var(--ks-paper)] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Issue lift plan</DialogTitle>
            <DialogDescription>
              The server re-evaluates the saved plan. Warnings require qualified
              review; critical lifts require critical-lift procedures.
            </DialogDescription>
          </DialogHeader>
          {blockers.length ? (
            <div role="alert">
              <p className="font-semibold text-[var(--ks-red)]">
                Resolve these blockers before issuing:
              </p>
              <ul className="mt-2 list-disc space-y-2 pl-5 text-sm">
                {blockers.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm">
              No automated issue blockers. The qualified lift director and
              operator must review the actual crane chart, configuration,
              procedures and site conditions.
            </p>
          )}
          <DialogFooter>
            <Button
              className="min-h-12"
              variant="outline"
              onClick={() => setIssueOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="min-h-12"
              disabled={!!blockers.length || busy || dirty}
              onClick={() => void setStatus("issued")}
            >
              {busy ? "Issuing…" : "Issue plan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function ModelImport({
  projectId,
  plans,
  pending,
  onDone,
}: {
  projectId: number;
  plans: RouterOutputs["lifts"]["list"];
  pending: string[];
  onDone: () => void;
}) {
  const model = useLiftModel(projectId),
    [open, setOpen] = useState(false),
    [target, setTarget] = useState("new"),
    [name, setName] = useState("Model lift plan"),
    [error, setError] = useState(""),
    [, navigate] = useLocation(),
    utils = trpc.useUtils();
  const row = trpc.lifts.get.useQuery(
      { id: Number(target) || 1 },
      { enabled: open && target !== "new" }
    ),
    create = trpc.lifts.create.useMutation(),
    save = trpc.lifts.save.useMutation(),
    busy = create.isPending || save.isPending;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--ks-accent)] bg-[var(--ks-accent-soft)] p-3">
        <span className="text-sm">
          {pending.length} selected model pieces ready for a lift. Unknown
          weights remain issue blockers.
        </span>
        <div className="flex gap-2">
          <Button
            className="min-h-12"
            disabled={model.loading || !!model.error}
            onClick={() => setOpen(true)}
          >
            Add to plan…
          </Button>
          <Button
            className="min-h-12"
            variant="outline"
            onClick={() => {
              clearModelPieces();
              onDone();
            }}
          >
            Dismiss
          </Button>
        </div>
        {model.error && (
          <p role="alert" className="text-sm text-[var(--ks-red)]">
            {errMsg(model.error)}
          </p>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-[var(--ks-paper)]">
          <DialogHeader>
            <DialogTitle>Add model pieces to a plan</DialogTitle>
            <DialogDescription>
              Creates a new lift at the assembly centroid and lowest modeled
              bottom elevation. Verify weights, coordinates, elevations and
              geometry before lifting.
            </DialogDescription>
          </DialogHeader>
          <SelectField
            label="Draft plan"
            value={target}
            onChange={v => {
              setTarget(v);
              setError("");
            }}
          >
            <option value="new">New draft plan</option>
            {plans
              .filter(p => p.status === "draft" && p.readable)
              .map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </SelectField>
          {target === "new" && (
            <Text label="New plan name" value={name} onChange={setName} />
          )}
          {error && (
            <p role="alert" className="text-sm text-[var(--ks-red)]">
              {error}
            </p>
          )}
          {row.error && target !== "new" && (
            <p role="alert">{errMsg(row.error)}</p>
          )}
          <DialogFooter>
            <Button
              className="min-h-12"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="min-h-12"
              disabled={
                busy ||
                model.loading ||
                !!model.error ||
                (target === "new"
                  ? !name.trim()
                  : !row.data?.data ||
                    row.data.status !== "draft" ||
                    row.data.projectId !== projectId)
              }
              onClick={async () => {
                try {
                  const base =
                    target === "new"
                      ? { ...defaultLiftPlanData(), lifts: [] }
                      : row.data?.data;
                  if (!base || base.lifts.length >= MAX_LIFTS) {
                    setError(
                      "This plan cannot accept another lift (maximum 60)."
                    );
                    return;
                  }
                  const lift = liftFromPieces(base, model.pieces, pending),
                    data = { ...base, lifts: [...base.lifts, lift] };
                  let id: number;
                  if (target === "new")
                    id = (
                      await create.mutateAsync({
                        projectId,
                        name: name.trim(),
                        data,
                      })
                    ).id;
                  else {
                    if (!row.data || row.data.status !== "draft") return;
                    id = row.data.id;
                    await save.mutateAsync({
                      id,
                      expectedVersion: row.data.version,
                      name: row.data.name,
                      data,
                    });
                    void utils.lifts.get.invalidate({ id });
                  }
                  clearModelPieces();
                  onDone();
                  void utils.lifts.list.invalidate({ projectId });
                  setOpen(false);
                  navigate(`/jobs/${projectId}/lifts/${id}`);
                } catch (e) {
                  setError(errMsg(e));
                }
              }}
            >
              {busy ? "Adding…" : "Add assembly lift"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
export default function JobLiftsPage() {
  const { projectId, params, can } = useJob(),
    canEdit = can("project.edit"),
    routeId = params.a && /^[1-9]\d*$/.test(params.a) ? Number(params.a) : null,
    q = trpc.lifts.list.useQuery({ projectId }),
    utils = trpc.useUtils(),
    [, navigate] = useLocation();
  const [newOpen, setNewOpen] = useState(false),
    [name, setName] = useState("Lift plan"),
    [pending, setPending] = useState(() => peekModelPieces(projectId));
  useEffect(
    () => setPending(peekModelPieces(projectId)),
    [projectId, params.a]
  );
  const create = trpc.lifts.create.useMutation(),
    duplicate = trpc.lifts.duplicate.useMutation(),
    remove = trpc.lifts.remove.useMutation();
  const refresh = () => void utils.lifts.list.invalidate({ projectId });
  if (params.a && !routeId)
    return <ErrorState error={{ message: "Invalid lift plan id." }} />;
  if (routeId)
    return (
      <SavedLiftEditor
        key={routeId}
        id={routeId}
        projectId={projectId}
        canEdit={canEdit}
      />
    );
  return (
    <div>
      <PageHeader
        eyebrow="Job field planning"
        title="Lift plans"
        subtitle="Draft, review and issue crane lift plans with version-controlled checks."
        actions={
          canEdit && (
            <Button
              className="min-h-12"
              onClick={() => {
                setName("Lift plan");
                setNewOpen(true);
              }}
            >
              New plan
            </Button>
          )
        }
      />
      <div className="space-y-4 p-3 sm:p-6">
        {pending.length > 0 && canEdit && (
          <ModelImport
            projectId={projectId}
            plans={q.data ?? []}
            pending={pending}
            onDone={() => setPending([])}
          />
        )}
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !q.data?.length ? (
          <EmptyState
            title="No lift plans yet"
            body="Create a draft or save a scratch plan from Tools."
          />
        ) : (
          <Panel title="Job lift plans">
            <div className="overflow-x-auto">
              <table className="ks-table w-full text-sm">
                <thead>
                  <tr>
                    {[
                      "Plan",
                      "Status",
                      "Crane",
                      "Chart",
                      "Lifts",
                      "Updated",
                      "Actions",
                    ].map(h => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {q.data.map(p => (
                    <tr key={p.id}>
                      <td>
                        <Link
                          className="inline-flex min-h-12 items-center font-medium underline"
                          href={`/jobs/${projectId}/lifts/${p.id}`}
                        >
                          {p.name}
                        </Link>
                        <span className="block text-xs text-[var(--ks-muted)]">
                          v{p.version}
                          {!p.readable && " · invalid stored document"}
                        </span>
                      </td>
                      <td>
                        <LiftStatus level={p.status} />
                      </td>
                      <td>{p.craneLabel ?? "—"}</td>
                      <td>
                        {p.chartName ?? "—"}
                        {p.demoChart && (
                          <strong className="block text-xs text-[var(--ks-amber)]">
                            Fictional demo
                          </strong>
                        )}
                      </td>
                      <td className="num">{p.liftCount}</td>
                      <td className="text-xs">
                        {fmtDateTime(p.updatedAt)}
                        <span className="block text-[var(--ks-muted)]">
                          {p.updatedByName ?? "—"}
                        </span>
                      </td>
                      <td>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            asChild
                            className="min-h-12"
                            variant="outline"
                          >
                            <Link href={`/jobs/${projectId}/lifts/${p.id}`}>
                              Open
                            </Link>
                          </Button>
                          {canEdit && (
                            <>
                              <Button
                                className="min-h-12"
                                variant="outline"
                                disabled={duplicate.isPending || !p.readable}
                                onClick={async () => {
                                  try {
                                    const copy = await duplicate.mutateAsync({
                                      id: p.id,
                                    });
                                    refresh();
                                    navigate(
                                      `/jobs/${projectId}/lifts/${copy.id}`
                                    );
                                  } catch (e) {
                                    toast.error(errMsg(e));
                                  }
                                }}
                              >
                                Duplicate
                              </Button>
                              {p.status === "draft" && (
                                <ConfirmButton
                                  size="lg"
                                  disabled={remove.isPending}
                                  destructive
                                  title={`Delete ${p.name}?`}
                                  body="Only draft plans can be deleted; issued and voided plans stay in the job record. This cannot be undone."
                                  onConfirm={async () => {
                                    try {
                                      await remove.mutateAsync({
                                        id: p.id,
                                        expectedVersion: p.version,
                                      });
                                      refresh();
                                      toast.success("Plan deleted.");
                                    } catch (e) {
                                      toast.error(errMsg(e));
                                    }
                                  }}
                                >
                                  Delete
                                </ConfirmButton>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="bg-[var(--ks-paper)]">
          <DialogHeader>
            <DialogTitle>New lift plan</DialogTitle>
            <DialogDescription>
              Starts with a fictional demo chart. Replace it before issuing or
              planning an actual lift.
            </DialogDescription>
          </DialogHeader>
          <Text label="Plan name" value={name} onChange={setName} />
          <DialogFooter>
            <Button
              className="min-h-12"
              variant="outline"
              onClick={() => setNewOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="min-h-12"
              disabled={!name.trim() || create.isPending}
              onClick={async () => {
                try {
                  const row = await create.mutateAsync({
                    projectId,
                    name: name.trim(),
                  });
                  refresh();
                  setNewOpen(false);
                  navigate(`/jobs/${projectId}/lifts/${row.id}`);
                } catch (e) {
                  toast.error(errMsg(e));
                }
              }}
            >
              {create.isPending ? "Creating…" : "Create draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
