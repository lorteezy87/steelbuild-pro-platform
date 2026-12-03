import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { errMsg } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import {
  enqueueProductionCapture,
  getOfflineVault,
  saveProductionContext,
  readProductionContext,
} from "@/features/offline/store";

type Context = RouterOutputs["production"]["context"];
export function ProductionCapture({
  projectId,
  pieces,
}: {
  projectId: number;
  pieces: { key: string; fingerprint: string }[];
}) {
  const utils = trpc.useUtils();
  const [older, setOlder] = useState<Context["events"]>([]),
    [nextCursor, setNextCursor] = useState<number | null>(null);
  const q = trpc.production.context.useQuery({ projectId }, { retry: false });
  const [cached, setCached] = useState<Context | null>(null);
  const [reportId, setReportId] = useState(""),
    [taskId, setTaskId] = useState(""),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false);
  const capture = trpc.production.capture.useMutation({ retry: false });
  const remove = trpc.production.void.useMutation({ retry: false });
  const pending = useRef<{ signature: string; requestId: string } | null>(null);
  useEffect(() => {
    if (q.data && getOfflineVault())
      void saveProductionContext(projectId, q.data).catch(() => {});
  }, [q.data, projectId]);
  useEffect(() => {
    if (getOfflineVault())
      void readProductionContext(projectId)
        .then(v => setCached(v as Context | null))
        .catch(() => {});
  }, [projectId]);
  const data = q.data ?? cached;
  useEffect(() => {
    setOlder([]);
    setNextCursor(data?.nextCursor ?? null);
  }, [data]);
  const report = data?.reports.find(r => r.id === Number(reportId));
  const chosen = new Set(pieces.map(p => p.key));
  const allEvents = [...(data?.events ?? []), ...older];
  const contributions = allEvents.filter(
    e => (!chosen.size || chosen.has(e.pieceKey)) && e.status !== "void"
  );
  const voided = allEvents.filter(
    e => (!chosen.size || chosen.has(e.pieceKey)) && e.status === "void"
  );
  async function save(offline: boolean) {
    if (!report || !taskId || !pieces.length) return;
    setBusy(true);
    const payload = {
      projectId,
      reportId: report.id,
      taskId: Number(taskId),
      workDate: report.reportDate,
      expectedRevision: report.revision,
      pieces,
    };
    const signature = JSON.stringify(payload);
    if (pending.current?.signature !== signature)
      pending.current = { signature, requestId: crypto.randomUUID() };
    const input = { ...payload, requestId: pending.current.requestId };
    try {
      if (offline) {
        await enqueueProductionCapture(input);
        toast.success(
          "Saved on this device. Open Field offline and tap Send now when you have a connection."
        );
      } else {
        await capture.mutateAsync(input);
        await q.refetch();
        toast.success(
          "Pieces captured to the draft report. Production becomes official only after approval."
        );
      }
      pending.current = null;
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="rounded border p-3 space-y-2"
      aria-label="Capture model production"
    >
      <h3 className="font-medium">Daily report production</h3>
      <p className="text-xs text-muted-foreground">
        Selected: {pieces.length}. Field milestones are observations. Only
        approved report contributions count as official production. Unknown
        weights count as one piece with no tonnage.
      </p>
      {!data && (
        <p className="text-sm">
          {q.error
            ? "Report context unavailable. Connect and open this job once before offline capture."
            : "Loading report context…"}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Draft daily report"
          className="h-9 rounded border bg-background px-2"
          value={reportId}
          onChange={e => setReportId(e.target.value)}
        >
          <option value="">Select draft report</option>
          {data?.reports
            .filter(r => r.status === "draft" || r.status === "rejected")
            .map(r => (
              <option key={r.id} value={r.id}>
                #{r.id} · {r.reportDate} · {r.status}
              </option>
            ))}
        </select>
        <select
          aria-label="Production sequence"
          className="h-9 rounded border bg-background px-2"
          value={taskId}
          onChange={e => setTaskId(e.target.value)}
        >
          <option value="">Select sequence</option>
          {data?.sequences.map(t => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          disabled={
            busy || !report || !taskId || !pieces.length || pieces.length > 200
          }
          onClick={() => void save(!navigator.onLine)}
        >
          Capture to daily report
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={
            busy || !report || !taskId || !pieces.length || pieces.length > 200
          }
          onClick={() => void save(true)}
        >
          Queue offline capture
        </Button>
      </div>
      {report && (
        <p className="text-xs">
          Work date: {report.reportDate}. Revision {report.revision}. Create the
          report in Daily reports if it is not listed.
        </p>
      )}
      {!!contributions.length && (
        <div className="space-y-2">
          <p className="text-xs">
            Existing contributions{" "}
            {chosen.size ? "for selected pieces" : "for this job"}. To correct
            approved production, reopen its report, void the contribution here,
            then capture and approve the corrected report.
          </p>
          <Input
            aria-label="Contribution void reason"
            placeholder="Reason for correction (at least 5 characters)"
            value={reason}
            onChange={e => setReason(e.target.value)}
          />
          {contributions.map(e => {
            const r = data?.reports.find(r => r.id === e.reportId);
            return (
              <div key={e.id} className="flex gap-2 items-center text-xs">
                <span>
                  {e.name} · report #{e.reportId} ·{" "}
                  {e.status === "approved"
                    ? "Approved / official"
                    : `${r?.status ?? "draft"} / unofficial`}{" "}
                  ·{" "}
                  {e.weightLb == null
                    ? "weight unknown"
                    : `${e.tons.toFixed(4)} tons`}
                </span>
                {r && (r.status === "draft" || r.status === "rejected") && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={remove.isPending || reason.trim().length < 5}
                    onClick={() =>
                      void remove
                        .mutateAsync({
                          projectId,
                          reportId: e.reportId,
                          eventId: e.id,
                          expectedRevision: r.revision,
                          reason,
                        })
                        .then(() => q.refetch())
                        .catch(error => toast.error(errMsg(error)))
                    }
                  >
                    Void contribution
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!!voided.length && (
        <details>
          <summary className="text-xs">
            Voided contribution history ({voided.length} loaded)
          </summary>
          {voided.map(e => (
            <p key={e.id} className="text-xs">
              {e.name} · report #{e.reportId} · {e.workDate} · void:{" "}
              {e.voidReason}
            </p>
          ))}
        </details>
      )}
      {data && (
        <p className="text-xs text-muted-foreground">
          Loaded {allEvents.length} of {data.eventTotal} contribution records.{" "}
          {chosen.size > 0
            ? "History is filtered to selected pieces. Clear selection to view all loaded records."
            : ""}
        </p>
      )}
      {nextCursor && (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void utils.production.history
              .fetch({ projectId, beforeId: nextCursor })
              .then(page => {
                setOlder(old => [
                  ...new Map(
                    [...old, ...page.events].map(event => [event.id, event])
                  ).values(),
                ]);
                setNextCursor(page.nextCursor);
              })
              .catch(error => toast.error(errMsg(error)))
          }
        >
          Load older contributions
        </Button>
      )}
    </section>
  );
}
