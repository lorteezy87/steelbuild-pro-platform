import { useState } from "react";
import { PageHeader, ErrorState } from "@/components/ks/Layout";
import { usePrefs } from "@/lib/prefs";
import { errMsg } from "@/lib/format";
import { PreferenceControls } from "@/features/settings/PreferenceControls";
import { Profile } from "@/features/settings/Profile";
import { NotificationList } from "@/features/settings/NotificationList";
import { Link, useSearch } from "wouter";
import { BillingNote } from "@/components/shell/BillingNote";
export default function Settings() {
  const {
    prefs,
    companyDefaults,
    update,
    reset,
    saving,
    loaded,
    error: loadError,
  } = usePrefs();
  const search = useSearch();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const save = async (work: Promise<void>) => {
    setError("");
    setSaved(false);
    try {
      await work;
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const showNotifications = new URLSearchParams(search).has("notifications");
  return (
    <div>
      <PageHeader
        eyebrow="Your workspace"
        title="Settings"
        subtitle="Make SteelBuild Pro work the way you do. Changes save automatically."
        actions={
          <>
            <Link
              href={
                showNotifications ? "/settings" : "/settings?notifications=1"
              }
              className="text-sm text-[var(--ks-accent-ink)] hover:underline"
            >
              {showNotifications
                ? "Hide notification list"
                : "View notifications"}
            </Link>
            <span role="status" className="text-xs text-muted-foreground">
              {saving
                ? "Saving…"
                : saved
                  ? "Saved"
                  : !loaded
                    ? "Loading server settings…"
                    : ""}
            </span>
          </>
        }
      />
      <div className="space-y-5 p-4 md:p-6">
        {showNotifications && <NotificationList />}
        {(error || loadError) && (
          <ErrorState error={{ message: error || loadError || "" }} />
        )}
        <PreferenceControls
          prefs={prefs}
          defaults={companyDefaults}
          saving={saving}
          onChange={patch => void save(update(patch))}
          onReset={section => void save(reset(section))}
        />
        <Profile />
        <div className="ks-panel p-4">
          <Link
            href="/getting-started"
            className="text-sm font-medium underline"
          >
            Getting started and company setup
          </Link>
          <div className="mt-2">
            <BillingNote />
          </div>
        </div>
      </div>
    </div>
  );
}
