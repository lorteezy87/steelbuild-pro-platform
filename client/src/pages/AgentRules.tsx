import { useEffect, useId, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { errMsg, fmtDateTime } from "@/lib/format";
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { thresholdError, type ThresholdKey } from "@shared/agentRules";

type Settings = RouterOutputs["agents"]["settings"];
type Threshold = Settings["thresholds"][number];

const UNIT: Record<Threshold["unit"], string> = {
  days: "days",
  "day of month": "of the month",
  dollars: "dollars",
  percent: "percent",
};

const shown = (v: unknown) =>
  v === true
    ? "on"
    : v === false
      ? "off"
      : v == null
        ? "none"
        : typeof v === "number"
          ? v.toLocaleString("en-US")
          : String(v);

/**
 * Agent rules (Pattern 5 — Settings / Configuration): which rules run, the numbers they compare against, and the
 * reminders, for the whole company. Switches save themselves; each group of numbers has its own Save. The list at
 * the foot says who changed what.
 * Administrators only.
 */
export default function AgentRules() {
  const { isAdmin } = useRefData();
  const utils = trpc.useUtils();
  const q = trpc.agents.settings.useQuery(undefined, { enabled: isAdmin });
  const done = (message: string) => {
    void utils.agents.settings.invalidate();
    void utils.agents.home.invalidate();
    void utils.agents.forJob.invalidate();
    toast.success(message);
  };
  const fail = (e: unknown) => {
    void utils.agents.settings.invalidate();
    toast.error(errMsg(e));
  };
  const setRule = trpc.agents.setRule.useMutation({
    onSuccess: r =>
      done(
        r.enabled
          ? "Rule switched on. It is checked on the next run."
          : "Rule switched off. Its open cards clear on the next run."
      ),
    onError: fail,
  });
  const setReminders = trpc.agents.setReminders.useMutation({
    onSuccess: () => done("Reminders saved."),
    onError: fail,
  });

  if (!isAdmin)
    return (
      <div>
        <PageHeader eyebrow="Operations / agents" title="Agent rules" />
        <EmptyState
          className="py-16"
          title="Administrators only"
          body="Ask an administrator to change which rules the agents run."
        />
      </div>
    );
  const d = q.data;
  return (
    <div>
      <PageHeader
        eyebrow="Operations / agents"
        title="Agent rules"
        subtitle="Which rules run on every active job, and the numbers they compare against. Changes take effect on the next check."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href="/agents">
                <ArrowLeft className="size-4" aria-hidden />
                Project agents
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/agents/tuning">Tune and replay</Link>
            </Button>
          </div>
        }
      />
      <div className="p-4 sm:p-6">
        <div className="mx-auto w-full max-w-4xl space-y-4">
          {q.isLoading ? (
            <Loading label="Loading agent rules" />
          ) : q.error ? (
            <ErrorState error={q.error} />
          ) : d ? (
            <>
              {d.agents.map(a => {
                const numbers = d.thresholds.filter(t => t.agent === a.key);
                return (
                  <Panel key={a.key} title={a.name} bodyClassName="p-0">
                    <ul className="divide-y divide-[var(--ks-rule-soft)]">
                      {a.rules.map(r => (
                        <RuleSwitch
                          key={r.rule}
                          label={r.label}
                          checked={r.enabled}
                          disabled={setRule.isPending}
                          onChange={enabled =>
                            setRule.mutate({
                              agent: a.key,
                              rule: r.rule,
                              enabled,
                            })
                          }
                        />
                      ))}
                    </ul>
                    {numbers.length > 0 && (
                      <div className="border-t border-[var(--ks-rule)] bg-[var(--ks-bone)] px-4 py-3">
                        <ThresholdGroup
                          name={a.name}
                          thresholds={numbers}
                          onSaved={done}
                        />
                      </div>
                    )}
                  </Panel>
                );
              })}

              <Panel title="Ranking">
                <ThresholdGroup
                  name="Ranking"
                  thresholds={d.thresholds.filter(t => t.agent === "ranking")}
                  onSaved={done}
                />
              </Panel>

              <Panel title="Reminders" bodyClassName="p-0">
                <ul className="divide-y divide-[var(--ks-rule-soft)]">
                  <RuleSwitch
                    label="Remind people about proposals waiting on a decision"
                    hint="Once the day before the need-by day, and once when it has passed."
                    checked={d.reminders.open}
                    disabled={setReminders.isPending}
                    onChange={open => setReminders.mutate({ open })}
                  />
                </ul>
                <div className="border-t border-[var(--ks-rule)] bg-[var(--ks-bone)] px-4 py-3">
                  <AdminRepeat
                    days={d.reminders.adminDays}
                    max={d.reminders.adminMaxDays}
                    disabled={setReminders.isPending}
                    onSave={adminDays => setReminders.mutate({ adminDays })}
                  />
                </div>
              </Panel>

              <Panel title="Recent changes" bodyClassName="p-0">
                {d.changes.length === 0 ? (
                  <EmptyState
                    className="py-8"
                    title="No changes yet"
                    body="Every rule switched, number changed and job muted is listed here with who did it."
                  />
                ) : (
                  <ul className="divide-y divide-[var(--ks-rule-soft)]">
                    {d.changes.map(c => (
                      <li key={c.id} className="px-4 py-2.5 text-[13px]">
                        <span className="font-medium text-[var(--ks-ink)]">
                          {c.what}
                        </span>
                        <span className="text-muted-foreground">
                          {": "}
                          {shown(c.before)} to {shown(c.after)}
                          {" · "}
                          {c.userName ?? "Someone"}
                          {" · "}
                          {fmtDateTime(c.at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function RuleSwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex min-h-11 items-center justify-between gap-4 px-4 py-2.5">
      <label htmlFor={id} className="min-w-0 text-sm text-[var(--ks-ink)]">
        {label}
        {hint && (
          <span className="block text-[13px] text-muted-foreground">
            {hint}
          </span>
        )}
      </label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </li>
  );
}

/**
 * One section's numbers, saved together. A field says what is wrong when it is left; Save stays off until something
 * changed and every field is valid.
 */
function ThresholdGroup({
  name,
  thresholds,
  onSaved,
}: {
  name: string;
  thresholds: Threshold[];
  onSaved: (message: string) => void;
}) {
  const saved = Object.fromEntries(
    thresholds.map(t => [t.key, String(t.value)])
  ) as Record<string, string>;
  const savedKey = thresholds.map(t => t.value).join(",");
  const [text, setText] = useState(saved);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    setText(saved);
    setTouched({});
    setFailed(null);
    // Reset only when the saved values change, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  const save = trpc.agents.setThresholds.useMutation({
    onSuccess: () => onSaved(`${name} saved. The next check uses it.`),
    onError: e => setFailed(errMsg(e)),
  });
  const errorOf = (t: Threshold) => {
    const raw = (text[t.key] ?? "").trim();
    const value = Number(raw);
    if (raw === "" || Number.isNaN(value)) return "Enter a whole number.";
    return thresholdError(t.key as ThresholdKey, value);
  };
  const dirty = thresholds.filter(
    t => (text[t.key] ?? "").trim() !== String(t.value)
  );
  const invalid = thresholds.some(t => errorOf(t) != null);
  const atDefaults = thresholds.every(t => t.value === t.def);
  function submit() {
    setTouched(Object.fromEntries(thresholds.map(t => [t.key, true])));
    if (invalid || !dirty.length) return;
    setFailed(null);
    save.mutate({
      values: dirty.map(t => ({
        key: t.key,
        value: Number(text[t.key].trim()),
      })),
    });
  }
  return (
    <div className="space-y-3">
      {thresholds.map(t => (
        <ThresholdField
          key={t.key}
          t={t}
          text={text[t.key] ?? ""}
          error={touched[t.key] ? errorOf(t) : null}
          disabled={save.isPending}
          onChange={v => setText(prev => ({ ...prev, [t.key]: v }))}
          onBlur={() => setTouched(prev => ({ ...prev, [t.key]: true }))}
          onEnter={submit}
        />
      ))}
      {failed && (
        <p role="alert" className="text-[13px] text-destructive">
          {failed}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          size="sm"
          disabled={save.isPending || !dirty.length || invalid}
          onClick={submit}
        >
          Save changes
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={save.isPending || (atDefaults && !dirty.length)}
          onClick={() => {
            setFailed(null);
            if (atDefaults) return setText(saved);
            save.mutate({
              values: thresholds.map(t => ({ key: t.key, value: null })),
            });
          }}
        >
          {atDefaults ? "Discard changes" : "Reset to defaults"}
          <span className="sr-only"> for {name}</span>
        </Button>
      </div>
    </div>
  );
}

function ThresholdField({
  t,
  text,
  error,
  disabled,
  onChange,
  onBlur,
  onEnter,
}: {
  t: Threshold;
  text: string;
  error: string | null;
  disabled?: boolean;
  onChange: (text: string) => void;
  onBlur: () => void;
  onEnter: () => void;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label
          htmlFor={id}
          className="min-w-0 flex-1 basis-56 text-[13px] text-[var(--ks-ink)]"
        >
          {t.label}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={id}
            inputMode="numeric"
            className="num h-11 w-28 text-right sm:h-9"
            value={text}
            disabled={disabled}
            aria-invalid={error != null}
            aria-describedby={`${id}-help`}
            onChange={e => onChange(e.target.value)}
            onBlur={onBlur}
            onKeyDown={e => {
              if (e.key === "Enter") onEnter();
            }}
          />
          <span className="w-24 text-[13px] text-muted-foreground">
            {UNIT[t.unit]}
          </span>
        </div>
      </div>
      <p
        id={`${id}-help`}
        className={
          error
            ? "mt-1 text-[13px] text-destructive"
            : "mt-1 text-[13px] text-muted-foreground"
        }
      >
        {error ??
          `Default ${t.def.toLocaleString("en-US")}. From ${t.min.toLocaleString("en-US")} to ${t.max.toLocaleString("en-US")}.`}
      </p>
    </div>
  );
}

function AdminRepeat({
  days,
  max,
  disabled,
  onSave,
}: {
  days: number;
  max: number;
  disabled?: boolean;
  onSave: (days: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState(String(days));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setText(String(days)), [days]);
  function commit() {
    const value = Number(text.trim());
    if (
      text.trim() === "" ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > max
    )
      return setError(`Enter a whole number from 0 to ${max}. 0 turns it off.`);
    setError(null);
    if (value !== days) onSave(value);
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label
          htmlFor={id}
          className="min-w-0 flex-1 basis-56 text-[13px] text-[var(--ks-ink)]"
        >
          Remind administrators again about past-due proposals every
          <span className="block text-muted-foreground">0 turns it off.</span>
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={id}
            inputMode="numeric"
            className="num h-11 w-28 text-right sm:h-9"
            value={text}
            disabled={disabled}
            aria-invalid={error != null}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={e => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            onBlur={commit}
            onKeyDown={e => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <span className="w-24 text-[13px] text-muted-foreground">days</span>
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} className="mt-1 text-[13px] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
