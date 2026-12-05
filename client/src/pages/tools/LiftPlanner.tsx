import { confirmAction } from "@/components/ks/confirmAction";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { PageHeader } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
import { defaultLiftPlanData, liftPlanDataSchema } from "@shared/lift";
import LiftPlannerEditor from "@/features/lift/LiftPlannerEditor";
import { SelectField, Text } from "@/features/lift/ui";
const KEY = "sbp.scratchLiftPlan";
function loadScratch() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { data: defaultLiftPlanData(), notice: "" };
    const parsed = liftPlanDataSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return { data: parsed.data, notice: "" };
    return {
      data: defaultLiftPlanData(),
      notice:
        "Saved scratch data was invalid and has been reset to a demo plan.",
    };
  } catch {
    return {
      data: defaultLiftPlanData(),
      notice: "Scratch data could not be read. A new demo plan is shown.",
    };
  }
}
export default function LiftPlannerPage() {
  const [initial] = useState(loadScratch),
    [data, setData] = useState(initial.data),
    [notice, setNotice] = useState(initial.notice),
    [saveOpen, setSaveOpen] = useState(false),
    [jobId, setJobId] = useState(""),
    [name, setName] = useState("Lift plan"),
    [, navigate] = useLocation();
  const jobs = trpc.lifts.editableJobs.useQuery(undefined, {
      enabled: saveOpen,
    }),
    job = trpc.projects.get.useQuery(
      { id: Number(jobId) || 1 },
      { enabled: saveOpen && !!jobId }
    ),
    create = trpc.lifts.create.useMutation(),
    utils = trpc.useUtils();
  const editable = !!job.data?.privileges.includes("project.edit");
  useEffect(() => {
    const parsed = liftPlanDataSchema.safeParse(data);
    if (!parsed.success) {
      setNotice(
        "Plan validation failed; the previous scratch autosave was retained. Correct the fields before saving."
      );
      return;
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(parsed.data));
    } catch {
      setNotice(
        "Browser storage is unavailable or full. Changes are not autosaved; save the plan to a job to retain it."
      );
    }
  }, [data]);
  return (
    <div>
      <PageHeader
        eyebrow="Field tools · browser-only scratch"
        title="Crane lift planner"
        subtitle="Test a lift, replace the demo chart, then save a reviewed plan to a job."
        actions={
          <>
            <Button
              className="min-h-12"
              variant="outline"
              onClick={async () => {
                if (
                  await confirmAction({
                    title: "Reset the scratch planner?",
                    body: "Everything in the scratch planner is replaced with the fictional demo plan.",
                    confirmLabel: "Reset planner",
                  })
                ) {
                  setData(defaultLiftPlanData());
                  setNotice("");
                }
              }}
            >
              Reset
            </Button>
            <Button className="min-h-12" onClick={() => setSaveOpen(true)}>
              Save to job…
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-3 sm:p-6">
        {notice && (
          <div
            role="alert"
            className="border border-[var(--ks-amber)] bg-[var(--ks-amber-soft)] p-3 text-sm text-[var(--ks-amber)]"
          >
            {notice}
            <button
              className="ml-3 min-h-12 underline"
              onClick={() => setNotice("")}
            >
              Dismiss
            </button>
          </div>
        )}
        <p className="text-xs text-[var(--ks-muted)]">
          Autosaved only in this browser under this profile. Stored/input units:
          feet and pounds; readouts follow your unit preferences.
        </p>
        <LiftPlannerEditor value={data} onChange={setData} />
      </div>
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="bg-[var(--ks-paper)]">
          <DialogHeader>
            <DialogTitle>Save scratch plan to a job</DialogTitle>
            <DialogDescription>
              Creates a new draft. The job must grant you project.edit; the
              server checks again.
            </DialogDescription>
          </DialogHeader>
          <SelectField label="Job" value={jobId} onChange={setJobId}>
            <option value="">Choose a job…</option>
            {jobs.data?.map(j => (
              <option key={j.id} value={j.id}>
                {j.code ? `${j.code} · ` : ""}
                {j.name}
              </option>
            ))}
          </SelectField>
          {jobs.error && (
            <p role="alert" className="text-sm text-[var(--ks-red)]">
              {errMsg(jobs.error)}
            </p>
          )}
          {job.error && (
            <p role="alert" className="text-sm text-[var(--ks-red)]">
              {errMsg(job.error)}
            </p>
          )}
          {jobId && job.data && !editable && (
            <p role="alert" className="text-sm text-[var(--ks-red)]">
              You cannot edit this job. Choose another job.
            </p>
          )}
          <Text label="Plan name" value={name} onChange={setName} />
          <DialogFooter>
            <Button
              className="min-h-12"
              variant="outline"
              onClick={() => setSaveOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="min-h-12"
              disabled={!jobId || !editable || !name.trim() || create.isPending}
              onClick={async () => {
                const parsed = liftPlanDataSchema.safeParse(data);
                if (!parsed.success) {
                  toast.error("Correct invalid plan fields before saving.");
                  return;
                }
                try {
                  const row = await create.mutateAsync({
                    projectId: Number(jobId),
                    name: name.trim(),
                    data: parsed.data,
                  });
                  void utils.lifts.list.invalidate({
                    projectId: Number(jobId),
                  });
                  setSaveOpen(false);
                  navigate(`/jobs/${jobId}/lifts/${row.id}`);
                } catch (e) {
                  toast.error(errMsg(e));
                }
              }}
            >
              {create.isPending ? "Saving…" : "Create draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
