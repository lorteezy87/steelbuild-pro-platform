import { Panel } from "@/components/ks/Layout";
import { trpc } from "@/lib/trpc";

const pct = (n: number, of: number) =>
  of ? `${Math.round((n / of) * 100)}%` : "–";

/**
 * Is "Draft from notes" saving the foreman time? Of the AI drafts that were submitted, how many went in with
 * the hours and tons exactly as drafted. Shown to approvers once the job has a draft.
 */
export function AiDraftStats({ projectId }: { projectId: number }) {
  const q = trpc.daily.aiDraftStats.useQuery({ projectId });
  const s = q.data;
  if (!s || !s.drafts) return null;
  const tiles = [
    {
      label: "Hours kept as drafted",
      value: pct(s.hoursKept, s.hoursScored),
      note: `${s.hoursKept} of ${s.hoursScored} submitted`,
    },
    {
      label: "Tons kept as drafted",
      value: pct(s.tonsKept, s.tonsScored),
      note: `${s.tonsKept} of ${s.tonsScored} submitted`,
    },
    {
      label: "Lines added by foreman",
      value: s.submitted ? (s.linesAdded / s.submitted).toFixed(1) : "–",
      note: "per submitted report",
    },
    {
      label: "AI drafts",
      value: String(s.drafts),
      note: `${s.submitted} submitted · about $${s.costUsd.toFixed(2)}`,
    },
  ];
  return (
    <Panel title={`AI drafts, last ${s.days} days`} bodyClassName="p-3">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(t => (
          <div key={t.label}>
            <dt className="label-caps">{t.label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">
              {t.value}
            </dd>
            <dd className="text-sm text-[var(--ks-muted)]">{t.note}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-[var(--ks-muted)]">
        Compared at each report's first submit. A drafted line counts as kept
        when its hours (or tons and pieces) went in unchanged.
      </p>
    </Panel>
  );
}
