import { useEffect, useState } from "react";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { PreferenceControls } from "@/features/settings/PreferenceControls";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
import {
  DEFAULT_PREFS,
  mergeOverrides,
  resetOverrides,
  resolvePrefs,
  type PrefsPatch,
  type PrefsSection,
} from "@shared/prefs";
export default function PrefDefaults() {
  const q = trpc.prefs.companyDefaults.useQuery();
  const utils = trpc.useUtils();
  const m = trpc.prefs.saveCompanyDefaults.useMutation();
  const [draft, setDraft] = useState<PrefsPatch | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(q.data.overrides);
  }, [q.data]);
  const save = async (
    next: PrefsPatch,
    patch?: PrefsPatch,
    resetSection?: PrefsSection
  ) => {
    setDraft(next);
    setSaved(false);
    setError("");
    try {
      const result = await m.mutateAsync({ defaults: {}, patch, resetSection });
      utils.prefs.companyDefaults.setData(undefined, result);
      void utils.prefs.get.invalidate();
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
      await q.refetch();
    }
  };
  if (q.isLoading || !draft)
    return q.error ? <ErrorState error={q.error} /> : <Loading />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="ks-section-title">Company user defaults</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Users inherit these settings until they override a value. Resetting
            a personal section restores the latest company defaults. Pinned
            jobs, personal contact details and saved views remain personal.
            Private start pages are ignored for users who cannot open them.
          </p>
        </div>
        <span role="status" className="text-xs text-muted-foreground">
          {m.isPending ? "Saving…" : saved ? "Saved" : ""}
        </span>
      </div>
      {error && <ErrorState error={{ message: error }} />}
      <fieldset disabled={m.isPending} className="min-w-0">
        <PreferenceControls
          company
          prefs={resolvePrefs(draft, {})}
          defaults={DEFAULT_PREFS}
          saving={m.isPending}
          onChange={patch => void save(mergeOverrides(draft, patch), patch)}
          onReset={section =>
            void save(resetOverrides(draft, section), undefined, section)
          }
        />
      </fieldset>
    </div>
  );
}
