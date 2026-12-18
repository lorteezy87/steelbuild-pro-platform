import { t } from "@/lib/i18n";
import { confirmAction } from "@/components/ks/confirmAction";
import { ErrorState, Loading, PageHeader } from "@/components/ks/Layout";
import { TimesheetEditor } from "@/features/time/TimesheetEditor";
import { WeekPicker } from "@/features/time/shared";
import { weekStart } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { useEffect, useState } from "react";
import { useSavedViews } from "@/features/views/useSavedViews";

export default function Timesheet() {
  const { today, ref } = useRefData();
  const [selectedWeek, setWeek] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jobFilter, setJobFilter] = useState("all");
  const view = useSavedViews("timesheet", {
    filters: { jobFilter },
    apply: c => setJobFilter((c.filters.jobFilter as string) ?? "all"),
  });
  const start = selectedWeek ?? weekStart(today);
  const query = trpc.time.week.useQuery(
    { weekStart: start },
    { enabled: !!ref, refetchOnWindowFocus: false }
  );
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  async function changeWeek(value: string) {
    if (value === start || busy) return;
    if (
      dirty &&
      !(await confirmAction({
        title: t("Discard unsaved timesheet changes?"),
        body: t("The hours typed since the last save are lost."),
        confirmLabel: t("Discard changes"),
      }))
    )
      return;
    setDirty(false);
    setWeek(value);
  }
  return (
    <>
      <PageHeader
        eyebrow={t("Crew hours")}
        title={t("Weekly timesheet")}
        subtitle={t(
          "Monday–Sunday · Saved and rejected time is editable. Approved field-report hours are read-only."
        )}
        actions={
          <WeekPicker
            value={start}
            today={today}
            onChange={changeWeek}
            disabled={busy}
          />
        }
      />
      {query.isLoading || !ref ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} />
      ) : query.data ? (
        <TimesheetEditor
          key={`${start}:${query.dataUpdatedAt}`}
          data={query.data}
          start={start}
          view={view}
          onDirty={setDirty}
          onBusy={setBusy}
        />
      ) : null}
    </>
  );
}
