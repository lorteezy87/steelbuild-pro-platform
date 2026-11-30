import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CardTable } from "@/components/ks/CardTable";
import {
  ConfirmButton,
  DateInput,
  RecordDrawer,
  SimpleSelect,
} from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Field,
  Kpi,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Pill, type Tone } from "@/components/ks/Status";
import { errMsg, fmtDateShort } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  GATE_STATES,
  RELEASE_GATES,
  RELEASE_GATE_KEYS,
  RELEASE_GATE_SHORT,
  RELEASE_RESULTS,
  defaultGates,
  openGates,
  type GateState,
  type ReleaseGates,
  type ReleaseResult,
} from "@shared/release";
import { useJob } from "./JobContext";

type List = RouterOutputs["release"]["list"];
type Entry = List["sequences"][number];
type Saved = NonNullable<Entry["record"]>;

const RESULT_TONE: Record<ReleaseResult, Tone> = {
  released: "green",
  ready: "blue",
  blocked: "red",
};
const GATE_TONE: Record<GateState, string> = {
  ready: "bg-[var(--ks-green-soft)] text-[var(--ks-green)]",
  not_ready: "bg-[var(--ks-red-soft)] text-[var(--ks-red-strong)]",
  not_required: "bg-[var(--ks-gray-soft)] text-[var(--ks-ink-2)]",
};

/** The nine gates as a strip of tags: green ready, red not ready, gray not required. */
function GateStrip({ gates }: { gates: ReleaseGates }) {
  return (
    <div className="flex flex-wrap gap-1">
      {RELEASE_GATE_KEYS.map(key => (
        <span
          key={key}
          title={`${RELEASE_GATES[key]}: ${GATE_STATES[gates[key]]}`}
          className={`num rounded px-1.5 py-0.5 text-[11px] font-semibold ${GATE_TONE[gates[key]]}`}
        >
          {RELEASE_GATE_SHORT[key]}
          <span className="sr-only">
            {" "}
            {RELEASE_GATES[key]}: {GATE_STATES[gates[key]]}
          </span>
        </span>
      ))}
    </div>
  );
}

type Draft = {
  gates: ReleaseGates;
  reviewDate: string | null;
  blockerOwner: string;
  nextAction: string;
  actionDue: string | null;
  reference: string;
};
const draftOf = (record: Saved | null, today: string): Draft => ({
  gates: record ? { ...record.gates } : defaultGates(),
  reviewDate: record ? record.reviewDate : today,
  blockerOwner: record?.blockerOwner ?? "",
  nextAction: record?.nextAction ?? "",
  actionDue: record?.actionDue ?? null,
  reference: record?.reference ?? "",
});

function Checklist({
  entry,
  today,
  canEdit,
  onClose,
}: {
  entry: Entry;
  today: string;
  canEdit: boolean;
  onClose: () => void;
}) {
  const { projectId } = useJob();
  const utils = trpc.useUtils();
  const record = entry.record;
  const [draft, setDraft] = useState<Draft>(() => draftOf(record, today));
  // A fresh copy when the saved record changes underneath (after a save, release or withdrawal).
  useEffect(() => {
    setDraft(draftOf(record, today));
  }, [record?.updatedAt, record?.id, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(draftOf(record, today)) || !record;
  const refresh = () => void utils.release.list.invalidate({ projectId });
  const onError = (e: unknown) => void toast.error(errMsg(e));
  const save = trpc.release.save.useMutation({
    onSuccess: () => {
      refresh();
      toast.success("Checklist saved.");
    },
    onError,
  });
  const release = trpc.release.release.useMutation({
    onSuccess: () => {
      refresh();
      toast.success("Sequence released.");
    },
    onError,
  });
  const withdraw = trpc.release.withdraw.useMutation({
    onSuccess: () => {
      refresh();
      toast.success("Release withdrawn.");
    },
    onError,
  });
  const remove = trpc.release.remove.useMutation({
    onSuccess: () => {
      refresh();
      onClose();
      toast.success("Checklist removed.");
    },
    onError,
  });
  const busy =
    save.isPending ||
    release.isPending ||
    withdraw.isPending ||
    remove.isPending;
  const open = openGates(draft.gates).length;
  const locked = !canEdit || !!record?.released;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft(current => ({ ...current, [key]: value }));

  return (
    <RecordDrawer
      open
      onOpenChange={next => !next && onClose()}
      eyebrow={record ? record.label : "New checklist"}
      title={entry.sequence.name}
      actions={
        record ? (
          <>
            <Pill tone={RESULT_TONE[record.result]} dot>
              {RELEASE_RESULTS[record.result]}
            </Pill>
            {record.released && (
              <span className="text-[13px] text-[var(--ks-ink-2)]">
                by {record.releasedBy} on {fmtDateShort(record.releaseDate)}
              </span>
            )}
          </>
        ) : (
          <Pill tone="gray">Not reviewed</Pill>
        )
      }
      footer={
        canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={busy || !dirty}
              onClick={() =>
                save.mutate({
                  projectId,
                  sequenceTaskId: entry.sequence.id,
                  values: {
                    gates: draft.gates,
                    reviewDate: draft.reviewDate,
                    blockerOwner: draft.blockerOwner || null,
                    nextAction: draft.nextAction || null,
                    actionDue: draft.actionDue,
                    reference: draft.reference || null,
                  },
                })
              }
            >
              {record ? "Save" : "Start checklist"}
            </Button>
            {record && !record.released && (
              <ConfirmButton
                variant="default"
                disabled={busy || dirty || record.openGates > 0}
                title={`Release ${entry.sequence.name}?`}
                body="This records you as the person who released the sequence, with today's date. Gates lock until the release is withdrawn."
                confirmLabel="Release"
                onConfirm={() => release.mutate({ id: record.id })}
              >
                Release
              </ConfirmButton>
            )}
            {record?.released && (
              <ConfirmButton
                disabled={busy}
                title="Withdraw this release?"
                body="The sequence goes back to not released and the gates can be changed again. The name and date on the release are cleared."
                confirmLabel="Withdraw release"
                onConfirm={() => withdraw.mutate({ id: record.id })}
              >
                Withdraw release
              </ConfirmButton>
            )}
            {record && (
              <div className="ml-auto">
                <ConfirmButton
                  variant="ghost"
                  destructive
                  disabled={busy}
                  title="Remove this checklist?"
                  body="The gates, the blocker notes and any release on it are deleted. The sequence itself is not touched."
                  confirmLabel="Remove checklist"
                  onConfirm={() => remove.mutate({ id: record.id })}
                >
                  Remove
                </ConfirmButton>
              </div>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {record && record.problems.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-[var(--ks-amber-soft)] px-3 py-2 text-[13.5px] text-[var(--ks-amber)]">
            {record.problems.map(problem => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        {record && !record.released && dirty && (
          <p className="text-[13px] text-[var(--ks-ink-2)]">
            Save your changes before releasing.
          </p>
        )}
        <section>
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="ks-section-title">Gates</h3>
            <span className="num text-[13px] text-[var(--ks-ink-2)]">
              {open} of {RELEASE_GATE_KEYS.length} not ready
            </span>
          </div>
          <div className="divide-y divide-[var(--ks-rule)] rounded-lg border border-[var(--ks-rule)]">
            {RELEASE_GATE_KEYS.map(key => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <span className="min-w-0 text-[13.5px]">
                  {RELEASE_GATES[key]}
                </span>
                <SimpleSelect<GateState>
                  size="sm"
                  className="w-36 shrink-0"
                  disabled={locked}
                  value={draft.gates[key]}
                  options={GATE_STATES}
                  onChange={value =>
                    value && set("gates", { ...draft.gates, [key]: value })
                  }
                />
              </div>
            ))}
          </div>
          {record?.released && canEdit && (
            <p className="mt-2 text-[13px] text-[var(--ks-ink-2)]">
              Gates are locked while the sequence is released.
            </p>
          )}
        </section>
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Review date">
            <DateInput
              disabled={!canEdit}
              value={draft.reviewDate}
              onChange={value => set("reviewDate", value)}
            />
          </Field>
          <Field label="Reference">
            <Input
              disabled={!canEdit}
              maxLength={200}
              placeholder="Pre-task meeting, JHA no."
              value={draft.reference}
              onChange={e => set("reference", e.target.value)}
            />
          </Field>
        </section>
        <section className="space-y-3">
          <h3 className="ks-section-title">Clearing a blocker</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Blocker owner">
              <Input
                disabled={!canEdit}
                maxLength={120}
                placeholder="GC, fabricator, crane company"
                value={draft.blockerOwner}
                onChange={e => set("blockerOwner", e.target.value)}
              />
            </Field>
            <Field label="Action due">
              <DateInput
                disabled={!canEdit}
                value={draft.actionDue}
                onChange={value => set("actionDue", value)}
              />
            </Field>
          </div>
          <Field label="Next action">
            <Textarea
              disabled={!canEdit}
              maxLength={500}
              rows={3}
              placeholder="What has to happen, and who is doing it"
              value={draft.nextAction}
              onChange={e => set("nextAction", e.target.value)}
            />
          </Field>
        </section>
      </div>
    </RecordDrawer>
  );
}

export default function Readiness() {
  const { projectId, can } = useJob();
  const query = trpc.release.list.useQuery({ projectId });
  const utils = trpc.useUtils();
  const [selected, setSelected] = useState<number | null>(null);
  const canEdit = can("task.edit");
  const removeOrphan = trpc.release.remove.useMutation({
    onSuccess: () => void utils.release.list.invalidate({ projectId }),
    onError: e => void toast.error(errMsg(e)),
  });
  const counts = useMemo(() => {
    const entries = query.data?.sequences ?? [];
    const by = (result: ReleaseResult) =>
      entries.filter(e => e.record?.result === result).length;
    return {
      released: by("released"),
      ready: by("ready"),
      blocked: by("blocked"),
      notReviewed: entries.filter(e => !e.record).length,
      problems: entries.filter(e => e.record?.problems.length).length,
    };
  }, [query.data]);

  if (query.isLoading) return <Loading />;
  if (query.error || !query.data) return <ErrorState error={query.error} />;
  const { sequences, orphans, today } = query.data;
  const current = sequences.find(e => e.sequence.id === selected) ?? null;

  return (
    <>
      <PageHeader
        title="Release readiness"
        subtitle="Go or no-go for each sequence before a crew starts on it. Every gate is set by hand; nothing here is filled in from the rest of the job."
      />
      <div className="space-y-4 p-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Kpi label="Released" value={counts.released} tone="green" />
          <Kpi label="Ready for release" value={counts.ready} />
          <Kpi label="Blocked" value={counts.blocked} tone="red" />
          <Kpi label="Not reviewed" value={counts.notReviewed} tone="gray" />
          <Kpi
            label="Record problems"
            value={counts.problems}
            tone={counts.problems ? "amber" : "gray"}
          />
        </div>
        <Panel title="Sequences">
          {sequences.length === 0 ? (
            <EmptyState
              icon={<ClipboardCheck className="size-6" />}
              title="No sequences on this job yet"
              body="Add sequences under Sequences & Tasks. Each one gets its own checklist here."
            />
          ) : (
            <div className="overflow-x-auto">
              <CardTable>
                <thead>
                  <tr>
                    {[
                      "Sequence",
                      "Result",
                      "Gates",
                      "Open",
                      "Review",
                      "Blocker owner",
                      "Next action",
                      "Action due",
                      "Released by",
                      "Record check",
                    ].map(heading => (
                      <th key={heading}>{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sequences.map(entry => {
                    const r = entry.record;
                    return (
                      <tr
                        key={entry.sequence.id}
                        className={
                          selected === entry.sequence.id
                            ? "is-selected"
                            : "cursor-pointer"
                        }
                        onClick={() => setSelected(entry.sequence.id)}
                      >
                        <td className="font-medium">
                          <button
                            className="text-left text-[var(--ks-accent-ink)]"
                            onClick={() => setSelected(entry.sequence.id)}
                          >
                            {entry.sequence.name}
                          </button>
                          {r && (
                            <div className="num text-[12px] font-normal text-[var(--ks-ink-2)]">
                              {r.label}
                            </div>
                          )}
                        </td>
                        <td>
                          {r ? (
                            <Pill tone={RESULT_TONE[r.result]} dot>
                              {RELEASE_RESULTS[r.result]}
                            </Pill>
                          ) : (
                            <Pill tone="gray">Not reviewed</Pill>
                          )}
                        </td>
                        <td>{r ? <GateStrip gates={r.gates} /> : "—"}</td>
                        <td className="num">{r ? r.openGates : "—"}</td>
                        <td className="num whitespace-nowrap">
                          {r ? fmtDateShort(r.reviewDate) || "—" : "—"}
                        </td>
                        <td>{r?.blockerOwner || "—"}</td>
                        <td className="max-w-64">{r?.nextAction || "—"}</td>
                        <td
                          className={`num whitespace-nowrap ${
                            r &&
                            !r.released &&
                            r.actionDue &&
                            r.actionDue < today
                              ? "hazard"
                              : ""
                          }`}
                        >
                          {r?.actionDue ? fmtDateShort(r.actionDue) : "—"}
                        </td>
                        <td className="whitespace-nowrap">
                          {r?.released
                            ? `${r.releasedBy ?? "—"} · ${fmtDateShort(r.releaseDate)}`
                            : "—"}
                        </td>
                        <td>
                          {!r ? (
                            "—"
                          ) : r.problems.length ? (
                            <span className="text-[var(--ks-amber)]">
                              {r.problems.join("; ")}
                            </span>
                          ) : (
                            <span className="text-[var(--ks-green)]">OK</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </CardTable>
            </div>
          )}
        </Panel>
        {orphans.length > 0 && (
          <Panel title="Checklists whose sequence is no longer a sequence">
            <ul className="divide-y divide-[var(--ks-rule)]">
              {orphans.map(orphan => (
                <li
                  key={orphan.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13.5px]"
                >
                  <span className="num font-medium">{orphan.label}</span>
                  <Pill tone={RESULT_TONE[orphan.result]}>
                    {RELEASE_RESULTS[orphan.result]}
                  </Pill>
                  <span className="text-[var(--ks-ink-2)]">
                    Reviewed {fmtDateShort(orphan.reviewDate) || "—"}
                  </span>
                  {canEdit && (
                    <div className="ml-auto">
                      <ConfirmButton
                        destructive
                        disabled={removeOrphan.isPending}
                        title={`Remove ${orphan.label}?`}
                        body="Its sequence was changed into a plain task, so it cannot be released or edited."
                        confirmLabel="Remove checklist"
                        onConfirm={() => removeOrphan.mutate({ id: orphan.id })}
                      >
                        Remove
                      </ConfirmButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      {current && (
        <Checklist
          key={current.sequence.id}
          entry={current}
          today={today}
          canEdit={canEdit}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
