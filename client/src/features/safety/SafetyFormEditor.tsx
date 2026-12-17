import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Copy, Plus, TriangleAlert, UserPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  RecordDrawer,
  SimpleSelect,
  UserSelect,
} from "@/components/ks/Controls";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { confirmAction } from "@/components/ks/confirmAction";
import { errMsg, fmtDate, fmtDateTime } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  JHA_TEMPLATES,
  PERMITS,
  PPE_ITEMS,
  SAFETY_FORM_KINDS,
  TOOLBOX_TOPICS,
  jhaProblems,
  type JhaStep,
  type SafetyFormInput,
  type SafetyFormKind,
} from "@shared/safety";

type Draft = Omit<SafetyFormInput, "projectId">;

const blankStep = (): JhaStep => ({ step: "", hazards: "", controls: "" });

function startDraft(kind: SafetyFormKind, today: string): Draft {
  return {
    kind,
    formDate: today,
    title: "",
    taskId: null,
    location: "",
    notes: "",
    steps: kind === "jha" ? [blankStep()] : [],
    ppe: [],
    permits: [],
    stopWork: "",
  };
}

/** A real label around its control, so the words name it and tapping them focuses it. */
function L({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 space-y-1 ${className ?? ""}`}>
      <span className="label-caps block">
        {label}
        {hint && (
          <span className="ml-1 normal-case text-[var(--ks-muted)]">
            {hint}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

function Checks({
  legend,
  options,
  value,
  onChange,
  disabled,
}: {
  legend: string;
  options: readonly string[];
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="label-caps mb-1">{legend}</legend>
      <div className="grid gap-x-4 sm:grid-cols-2">
        {options.map(o => (
          <label
            key={o}
            className="flex min-h-11 items-center gap-2 text-[14px]"
          >
            <Checkbox
              checked={value.includes(o)}
              disabled={disabled}
              onCheckedChange={on =>
                onChange(on ? [...value, o] : value.filter(x => x !== o))
              }
            />
            {o}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * One JHA or toolbox talk: what the work is, its hazards and controls (or the talking points), then the crew
 * signs in on the foreman's phone and the foreman marks it done. A done form is locked.
 */
export function SafetyFormEditor({
  projectId,
  formId,
  newKind,
  today,
  onClose,
  onSaved,
}: {
  projectId: number;
  formId: number | null;
  newKind: SafetyFormKind | null;
  today: string;
  onClose: () => void;
  onSaved: (id: number) => void;
}) {
  const utils = trpc.useUtils();
  const q = trpc.safety.forms.get.useQuery(
    { id: formId ?? 0 },
    { enabled: formId != null }
  );
  const list = trpc.safety.forms.list.useQuery({ projectId });
  const tasksQ = trpc.tasks.list.useQuery({ projectId });
  const { userName } = useRefData();
  const [draft, setDraft] = useState<Draft | null>(
    newKind ? startDraft(newKind, today) : null
  );
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (q.data && !dirty) {
      const f = q.data.form;
      setDraft({
        kind: f.kind,
        formDate: f.formDate,
        title: f.title,
        taskId: f.taskId,
        location: f.location,
        notes: f.notes,
        steps: f.kind === "jha" && !f.steps.length ? [blankStep()] : f.steps,
        ppe: f.ppe,
        permits: f.permits,
        stopWork: f.stopWork,
      });
    }
  }, [q.data, dirty]);

  const refresh = () => {
    void utils.safety.forms.list.invalidate({ projectId });
    if (formId) void utils.safety.forms.get.invalidate({ id: formId });
    void utils.field.today.invalidate();
  };
  const save = trpc.safety.forms.save.useMutation({
    onSuccess: r => {
      setDirty(false);
      refresh();
      toast.success("Saved.");
      if (r.id !== formId) onSaved(r.id);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const copy = trpc.safety.forms.copy.useMutation({
    onSuccess: r => {
      setDirty(false);
      refresh();
      onSaved(r.id);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const sign = trpc.safety.forms.sign.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  const unsign = trpc.safety.forms.unsign.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  const complete = trpc.safety.forms.complete.useMutation({
    onSuccess: () => {
      refresh();
      toast.success("Marked done.");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const reopen = trpc.safety.forms.reopen.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.safety.forms.remove.useMutation({
    onSuccess: () => {
      refresh();
      setDirty(false);
      onClose();
    },
    onError: e => toast.error(errMsg(e)),
  });
  const [visitor, setVisitor] = useState({ name: "", company: "" });
  const [pick, setPick] = useState<number | null>(null);

  const sequences = useMemo(
    () =>
      (tasksQ.data?.tasks ?? []).filter(
        t => t.kind === "sequence" || (!t.isSummary && t.kind === "task")
      ),
    [tasksQ.data]
  );
  const data = q.data;
  const locked = data?.form.status === "done" || data?.canWrite === false;
  const kind = draft?.kind ?? newKind ?? "jha";
  const set = (patch: Partial<Draft>) => {
    setDraft(d => (d ? { ...d, ...patch } : d));
    setDirty(true);
  };
  const close = async () => {
    if (
      dirty &&
      !(await confirmAction({
        title: "Leave without saving?",
        body: "Your changes to this form are not saved.",
        confirmLabel: "Discard changes",
        destructive: true,
      }))
    )
      return;
    onClose();
  };
  const signedIds = new Set(
    (data?.signatures ?? []).map(x => x.userId).filter(Boolean)
  );
  const recent = (data?.recentCrew ?? []).filter(id => !signedIds.has(id));
  const earlier = (list.data?.forms ?? []).filter(
    f => f.kind === kind && f.id !== formId
  );
  const problems = draft
    ? jhaProblems({
        kind,
        steps: draft.steps,
        ppe: draft.ppe,
        notes: draft.notes ?? "",
      })
    : [];

  const body =
    formId && q.isLoading ? (
      <Loading />
    ) : formId && q.error ? (
      <ErrorState error={q.error} />
    ) : !draft ? (
      <Loading />
    ) : (
      <div className="space-y-5">
        {!formId && (
          <div className="space-y-3 rounded border border-[var(--ks-rule)] p-3">
            <L label={kind === "jha" ? "Start from a template" : "Topic"}>
              <SimpleSelect
                value={null}
                placeholder={
                  kind === "jha" ? "Pick the work…" : "Pick a topic…"
                }
                onChange={key => {
                  if (kind === "jha") {
                    const t = JHA_TEMPLATES.find(x => x.key === key);
                    if (t)
                      set({
                        title: t.title,
                        steps: t.steps,
                        ppe: t.ppe,
                        permits: t.permits,
                      });
                  } else {
                    const t = TOOLBOX_TOPICS.find(x => x.key === key);
                    if (t) set({ title: t.title, notes: t.points });
                  }
                }}
                options={(kind === "jha" ? JHA_TEMPLATES : TOOLBOX_TOPICS).map(
                  t => ({ value: t.key, label: t.title })
                )}
              />
            </L>
            {earlier.length > 0 && (
              <div className="space-y-1">
                <span className="label-caps block">Or copy a recent one</span>
                <div className="flex flex-wrap gap-2">
                  {earlier.slice(0, 4).map(f => (
                    <Button
                      key={f.id}
                      size="sm"
                      variant="outline"
                      disabled={copy.isPending}
                      onClick={() =>
                        copy.mutate({ id: f.id, formDate: draft.formDate })
                      }
                    >
                      <Copy className="size-4" />
                      {fmtDate(f.formDate)} · {f.title}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <fieldset disabled={locked} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
            <L label="Date">
              <Input
                type="date"
                className="num"
                value={draft.formDate}
                onChange={e => set({ formDate: e.target.value })}
              />
            </L>
            <L label={kind === "jha" ? "Work" : "Topic"}>
              <Input
                value={draft.title}
                onChange={e => set({ title: e.target.value })}
              />
            </L>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <L label="Sequence" hint="(optional)">
              <SimpleSelect
                value={draft.taskId != null ? String(draft.taskId) : null}
                allowNone
                noneLabel="Not tied to a sequence"
                onChange={v => set({ taskId: v ? Number(v) : null })}
                options={sequences.map(t => ({
                  value: String(t.id),
                  label: t.name,
                }))}
                disabled={locked}
              />
            </L>
            <L label="Location" hint="(optional)">
              <Input
                value={draft.location}
                placeholder="Grid lines, level"
                onChange={e => set({ location: e.target.value })}
              />
            </L>
          </div>
          {kind === "jha" ? (
            <>
              <h3 className="text-[15px] font-semibold">
                Steps, hazards and controls
              </h3>
              {draft.steps.map((st, i) => (
                <div
                  key={i}
                  className="space-y-2 rounded border border-[var(--ks-rule)] p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="label-caps">Step {i + 1}</span>
                    {!locked && draft.steps.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove step ${i + 1}`}
                        onClick={() =>
                          set({ steps: draft.steps.filter((_, n) => n !== i) })
                        }
                      >
                        <X className="size-4" />
                        Remove
                      </Button>
                    )}
                  </div>
                  {(["step", "hazards", "controls"] as const).map(k => (
                    <L
                      key={k}
                      label={
                        k === "step"
                          ? "Task step"
                          : k === "hazards"
                            ? "Hazards"
                            : "Controls"
                      }
                    >
                      <Textarea
                        rows={k === "step" ? 1 : 2}
                        value={st[k]}
                        onChange={e =>
                          set({
                            steps: draft.steps.map((x, n) =>
                              n === i ? { ...x, [k]: e.target.value } : x
                            ),
                          })
                        }
                      />
                    </L>
                  ))}
                </div>
              ))}
              {!locked && (
                <Button
                  variant="outline"
                  onClick={() => set({ steps: [...draft.steps, blankStep()] })}
                >
                  <Plus className="size-4" />
                  Add step
                </Button>
              )}
              <Checks
                legend="PPE"
                options={PPE_ITEMS}
                value={draft.ppe}
                onChange={ppe => set({ ppe })}
                disabled={locked}
              />
              <Checks
                legend="Permits and plans in place"
                options={PERMITS}
                value={draft.permits}
                onChange={permits => set({ permits })}
                disabled={locked}
              />
              <L label="Stop-work items" hint="(optional)">
                <Textarea
                  rows={2}
                  value={draft.stopWork}
                  placeholder="Wind over 30 mph, lightning within 10 miles"
                  onChange={e => set({ stopWork: e.target.value })}
                />
              </L>
              <L label="Notes" hint="(optional)">
                <Textarea
                  rows={2}
                  value={draft.notes}
                  onChange={e => set({ notes: e.target.value })}
                />
              </L>
            </>
          ) : (
            <L label="Talking points">
              <Textarea
                rows={8}
                value={draft.notes}
                onChange={e => set({ notes: e.target.value })}
              />
            </L>
          )}
        </fieldset>

        {formId && data && (
          <section className="space-y-3">
            <h3 className="text-[15px] font-semibold">
              Crew sign-in ({data.signatures.length})
            </h3>
            {data.signatures.length > 0 && (
              <ul className="divide-y divide-[var(--ks-rule)] rounded border border-[var(--ks-rule)]">
                {data.signatures.map(x => (
                  <li
                    key={x.id}
                    className="flex min-h-11 flex-wrap items-center gap-2 px-3 py-2"
                  >
                    <Check
                      aria-hidden
                      className="size-4 text-[var(--ks-green)]"
                    />
                    <span className="font-medium">{x.name}</span>
                    {x.company && (
                      <span className="text-[var(--ks-muted)]">
                        {x.company}
                      </span>
                    )}
                    <span className="num ml-auto text-[12px] text-[var(--ks-muted)]">
                      {fmtDateTime(x.signedAt)}
                    </span>
                    {!locked && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${x.name}`}
                        onClick={() => unsign.mutate({ id: x.id })}
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                    {x.expired.map(e => (
                      <span
                        key={e.label}
                        className="flex w-full items-center gap-1 text-[12px] text-[var(--ks-red)]"
                      >
                        <TriangleAlert aria-hidden className="size-3.5" />
                        {e.label} expired {fmtDate(e.expiresOn)}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {!locked && (
              <div className="space-y-3">
                {recent.length > 0 && (
                  <div className="space-y-1">
                    <span className="label-caps block">
                      On this job lately: tap to sign in
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {recent.map(id => (
                        <Button
                          key={id}
                          variant="outline"
                          disabled={sign.isPending}
                          onClick={() => sign.mutate({ formId, userId: id })}
                        >
                          <UserPlus className="size-4" />
                          {userName(id)}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <L label="Anyone in the register" className="min-w-56 flex-1">
                    <UserSelect
                      value={pick}
                      onChange={setPick}
                      includePassive
                      filter={u => !signedIds.has(u.id)}
                    />
                  </L>
                  <Button
                    variant="outline"
                    disabled={!pick || sign.isPending}
                    onClick={() => {
                      if (pick) sign.mutate({ formId, userId: pick });
                      setPick(null);
                    }}
                  >
                    Sign in
                  </Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <L label="Visitor or other trade" className="min-w-40 flex-1">
                    <Input
                      value={visitor.name}
                      placeholder="Name"
                      onChange={e =>
                        setVisitor(v => ({ ...v, name: e.target.value }))
                      }
                    />
                  </L>
                  <L
                    label="Company"
                    hint="(optional)"
                    className="min-w-40 flex-1"
                  >
                    <Input
                      value={visitor.company}
                      onChange={e =>
                        setVisitor(v => ({ ...v, company: e.target.value }))
                      }
                    />
                  </L>
                  <Button
                    variant="outline"
                    disabled={!visitor.name.trim() || sign.isPending}
                    onClick={() => {
                      sign.mutate({ formId, ...visitor });
                      setVisitor({ name: "", company: "" });
                    }}
                  >
                    Sign in
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}
        {!locked && problems.length > 0 && (
          <ul className="space-y-1 text-[13px] text-[var(--ks-muted)]">
            {problems.map(p => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {data?.form.status === "done" && (
          <p className="text-[13px] text-[var(--ks-muted)]">
            Done {fmtDateTime(data.form.completedAt)} by{" "}
            {data.form.leaderName ?? userName(data.form.leaderId)}. Locked.
          </p>
        )}
      </div>
    );

  const footer = draft && (
    <div className="flex flex-wrap items-center gap-2">
      {!locked && (
        <Button
          disabled={save.isPending || !draft.title.trim()}
          variant={formId ? "outline" : "default"}
          onClick={() =>
            save.mutate({ ...draft, id: formId ?? undefined, projectId })
          }
        >
          {formId ? "Save" : "Save and sign the crew in"}
        </Button>
      )}
      {formId && !locked && (
        <Button
          disabled={
            complete.isPending ||
            dirty ||
            problems.length > 0 ||
            !data?.signatures.length
          }
          title={
            dirty
              ? "Save first"
              : !data?.signatures.length
                ? "Sign the crew in first"
                : undefined
          }
          onClick={() => complete.mutate({ id: formId })}
        >
          Mark done
        </Button>
      )}
      {formId && data?.form.status === "done" && (
        <Button
          variant="outline"
          onClick={() => copy.mutate({ id: formId, formDate: today })}
        >
          <Copy className="size-4" />
          Use again today
        </Button>
      )}
      {formId && data?.form.status === "done" && data.canReopen && (
        <Button variant="outline" onClick={() => reopen.mutate({ id: formId })}>
          Reopen
        </Button>
      )}
      {formId && !locked && (
        <Button
          variant="ghost"
          className="ml-auto text-[var(--ks-red)]"
          onClick={async () => {
            if (
              await confirmAction({
                title: "Delete this form?",
                body: "The form and its sign-in are removed. This cannot be undone.",
                confirmLabel: "Delete form",
                destructive: true,
              })
            )
              remove.mutate({ id: formId });
          }}
        >
          Delete
        </Button>
      )}
    </div>
  );

  return (
    <RecordDrawer
      open
      onOpenChange={o => {
        if (!o) void close();
      }}
      width={760}
      eyebrow={SAFETY_FORM_KINDS[kind]}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {draft?.title ||
            (formId ? "…" : `New ${SAFETY_FORM_KINDS[kind].toLowerCase()}`)}
          {data && (
            <Pill tone={data.form.status === "done" ? "green" : "amber"}>
              {data.form.status === "done" ? "Done" : "Draft"}
            </Pill>
          )}
        </span>
      }
      footer={footer}
    >
      {body}
    </RecordDrawer>
  );
}
