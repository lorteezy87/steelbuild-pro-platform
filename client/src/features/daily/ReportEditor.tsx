import { t } from "@/lib/i18n";
import { PRINT_TAB } from "@/lib/links";
import { useEffect, useState } from "react";
import { CloudSun } from "lucide-react";
import { toast } from "sonner";
import { CommentsPanel } from "@/components/ks/Collab";
import {
  ConfirmButton,
  DateInput,
  RecordDrawer,
  UserSelect,
} from "@/components/ks/Controls";
import { ErrorState, Field, Loading, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  errMsg,
  fmtDate,
  fmtDateTime,
  fmtHours,
  fmtTons,
  isConflict,
} from "@/lib/format";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { ReportAttachments } from "./ReportAttachments";
import { reportWarnings, startFromPrevious } from "./reportChecks";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DraftFromNotes } from "./DraftFromNotes";
import { mergeDraft, photoForReport, type DraftPhoto } from "./aiDraft";
import { decodeDraft, draftKey } from "./localDraft";
import {
  ReportLines,
  type CrewLine,
  type EquipmentLine,
  type ProgressLine,
} from "./ReportLines";

type ReportData = RouterOutputs["daily"]["get"];
export const reportTone = (status: string) =>
  status === "approved"
    ? "green"
    : status === "submitted"
      ? "blue"
      : status === "rejected"
        ? "red"
        : "gray";

export function ReportEditor({
  projectId,
  reportId,
  canCreate,
  canUpload,
  onClose,
  onSaved,
  onChanged,
}: {
  projectId: number;
  reportId: number | null;
  canCreate: boolean;
  canUpload: boolean;
  onClose: () => void;
  onSaved: (id: number) => void;
  onChanged: () => void;
}) {
  const q = trpc.daily.get.useQuery(
    { id: reportId ?? 0 },
    { enabled: !!reportId }
  );
  const wrongJob = q.data && q.data.report.projectId !== projectId;
  return (
    <RecordDrawer
      open
      width={1000}
      title={
        reportId
          ? `${t("Daily report")} · ${q.data ? fmtDate(q.data.report.reportDate) : t("Loading…")}`
          : t("New daily field report")
      }
      eyebrow={t("Field record")}
      onOpenChange={open => !open && onClose()}
    >
      {reportId && q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : wrongJob ? (
        <ErrorState error={{ message: t("Report belongs to another job.") }} />
      ) : (
        <ReportForm
          key={`${reportId ?? "new"}-${q.data?.report.updatedAt?.toISOString() ?? ""}`}
          projectId={projectId}
          data={q.data}
          canCreate={canCreate}
          canUpload={canUpload}
          onClose={onClose}
          onSaved={onSaved}
          onChanged={onChanged}
        />
      )}
    </RecordDrawer>
  );
}

function ReportForm({
  projectId,
  data,
  canCreate,
  canUpload,
  onClose,
  onSaved,
  onChanged,
}: {
  projectId: number;
  data?: ReportData;
  canCreate: boolean;
  canUpload: boolean;
  onClose: () => void;
  onSaved: (id: number) => void;
  onChanged: () => void;
}) {
  const { today, ref, userName } = useRefData();
  const taskQuery = trpc.tasks.list.useQuery({ projectId });
  const utils = trpc.useUtils();
  const report = data?.report;
  const editable = data ? data.canEdit : canCreate;
  const [head, setHead] = useState({
    reportDate: report?.reportDate ?? today,
    foremanId: report?.foremanId ?? ref?.me.id ?? null,
    weather: report?.weather ?? "",
    temperature: report?.temperature ?? "",
    workPerformed: report?.workPerformed ?? "",
    safetyNotes: report?.safetyNotes ?? "",
    delayNotes: report?.delayNotes ?? "",
  });
  const [crew, setCrew] = useState<CrewLine[]>(
    (data?.crew ?? []).map(c => ({
      userId: c.userId ?? 0,
      jobRoleId: c.jobRoleId,
      taskId: c.taskId,
      stHours: c.stHours,
      otHours: c.otHours,
    }))
  );
  const [equipment, setEquipment] = useState<EquipmentLine[]>(
    (data?.equipment ?? []).map(e => ({
      equipmentId: e.equipmentId,
      operatingHours: e.operatingHours,
      standbyHours: e.standbyHours,
    }))
  );
  const [progress, setProgress] = useState<ProgressLine[]>(
    (data?.progress ?? [])
      .filter(p => !p.productionEventId)
      .map(p => ({
        taskId: p.taskId,
        tons: p.tons,
        pieces: p.pieces,
        note: p.note,
      }))
  );
  const [reason, setReason] = useState("");
  // Photos picked in Draft from notes; attached to the report when it is saved.
  const [draftPhotos, setDraftPhotos] = useState<DraftPhoto[]>([]);
  /** Used for each of those photos that has no location of its own. */
  const [photoLocation, setPhotoLocation] = useState("");
  const [attaching, setAttaching] = useState<string | null>(null);
  // The AI draft put into this form, linked to the report on Save so its submit can be compared with it.
  const [aiDraftId, setAiDraftId] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const [localNote, setLocalNote] = useState("");
  // Only an earlier version of the app wrote these copies; most devices have none, and then nothing is shown.
  const [hasSavedCopy, setHasSavedCopy] = useState(false);
  const myId = ref?.me.id;
  const savedReportId = report?.id ?? null;
  useEffect(() => {
    if (!myId) return;
    try {
      setHasSavedCopy(
        window.localStorage.getItem(
          draftKey({
            origin: window.location.origin,
            userId: myId,
            projectId,
            reportId: savedReportId,
          })
        ) !== null
      );
    } catch {
      setHasSavedCopy(false);
    }
  }, [myId, projectId, savedReportId]);
  const localScope = () => {
    if (!ref?.me.id)
      throw new Error(t("Wait for your account to load, then try again."));
    return {
      origin: window.location.origin,
      userId: ref.me.id,
      projectId,
      reportId: report?.id ?? null,
    };
  };
  const localAction = async (action: "download" | "clear") => {
    setBusy(true);
    try {
      const scope = localScope();
      const key = draftKey(scope);
      if (action === "clear") {
        window.localStorage.removeItem(key);
        setHasSavedCopy(false);
        setLocalNote(t("Saved copy deleted from this device."));
      } else {
        const raw = window.localStorage.getItem(key);
        if (!raw)
          throw new Error(
            t("There is no saved copy of this report on this device.")
          );
        decodeDraft(raw, scope);
        const url = URL.createObjectURL(
          new Blob([raw], { type: "application/json" })
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = `daily-recovery-${projectId}-${report?.id ?? "new"}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setLocalNote(
          t(
            "Saved copy downloaded. It is not added to the report automatically, and it holds no photos."
          )
        );
      }
    } catch (error) {
      toast.error(errMsg(error));
      // Someone else changed the report. Show the current one, unless this screen holds unsaved edits:
      // those stay on screen so nothing typed is lost.
      if (isConflict(error) && !editable) await refresh();
    } finally {
      setBusy(false);
    }
  };
  // A new report starts from the last one on this job: crew, equipment and open sequences, no tons.
  const prev = trpc.daily.previous.useQuery(
    { projectId, before: head.reportDate || today },
    { enabled: !data && canCreate && !!head.reportDate, staleTime: 60_000 }
  );
  const [prefilled, setPrefilled] = useState<{
    date: string;
    crew: number;
    equipment: number;
    sequences: number;
  } | null>(null);
  const [prefillDone, setPrefillDone] = useState(false);
  useEffect(() => {
    if (prefillDone || data || !prev.data || !taskQuery.data) return;
    setPrefillDone(true);
    if (crew.length || equipment.length || progress.length) return;
    const open = new Set(
      taskQuery.data.tasks
        .filter(t => !t.isSummary && t.percentComplete < 100)
        .map(t => t.id)
    );
    const start = startFromPrevious(prev.data, open);
    setCrew(start.crew);
    setEquipment(start.equipment);
    setProgress(start.progress);
    setPrefilled({
      date: prev.data.reportDate,
      crew: start.crew.length,
      equipment: start.equipment.length,
      sequences: start.progress.length,
    });
  }, [prefillDone, data, prev.data, taskQuery.data, crew, equipment, progress]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const checkThenSubmit = () => {
    const taskName = (id: number) => {
      const t = taskQuery.data?.tasks.find(x => x.id === id);
      return t ? `${t.wbs} ${t.name}` : `Sequence ${id}`;
    };
    const found = reportWarnings(
      { workPerformed: head.workPerformed, crew, equipment, progress },
      {
        person: id => ref?.users.find(u => u.id === id)?.name ?? `Person ${id}`,
        equipment: id =>
          ref?.equipment.find(e => e.id === id)?.name ?? `Equipment ${id}`,
        task: taskName,
      }
    );
    if (found.length) setWarnings(found);
    else
      void perform(() => saveReport(true), t("Report submitted for approval."));
  };
  const siteWeather = trpc.daily.siteWeather.useMutation();
  const [weatherNote, setWeatherNote] = useState("");
  const fillWeather = async (quiet: boolean) => {
    try {
      const now = await siteWeather.mutateAsync({ projectId });
      // Never overwrite what the foreman already typed unless they asked for it.
      setHead(h => ({
        ...h,
        weather: quiet && h.weather ? h.weather : now.weather,
        temperature: quiet && h.temperature ? h.temperature : now.temperature,
      }));
      setWeatherNote(
        t("From weather station {station}. Edit if the site differs.", {
          station: now.station,
        })
      );
    } catch (error) {
      if (quiet) setWeatherNote("");
      else setWeatherNote(errMsg(error));
    }
  };
  // A new report for today starts with the current weather at the site.
  const isNewToday = !data && canCreate && head.reportDate === today;
  useEffect(() => {
    if (isNewToday && navigator.onLine) void fillWeather(true);
    // Once, when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = trpc.daily.save.useMutation();
  const uploadPhoto = trpc.daily.uploadPhoto.useMutation();
  const submit = trpc.daily.submit.useMutation();
  const approve = trpc.daily.approve.useMutation();
  const reject = trpc.daily.reject.useMutation();
  const reopen = trpc.daily.reopen.useMutation();
  const remove = trpc.daily.remove.useMutation();
  const refresh = async () => {
    await Promise.all([
      utils.daily.list.invalidate({ projectId }),
      utils.daily.pending.invalidate(),
      utils.daily.get.invalidate(),
      utils.tasks.list.invalidate({ projectId }),
      utils.time.week.invalidate(),
      utils.resources.workload.invalidate(),
      utils.financials.summary.invalidate({ projectId }),
    ]);
    onChanged();
  };
  const perform = async (
    fn: () => Promise<unknown>,
    message: string,
    close = false
  ) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
      toast.success(message);
      if (close) onClose();
    } catch (error) {
      toast.error(errMsg(error));
      // Someone else changed the report. Show the current one, unless this screen holds unsaved edits:
      // those stay on screen so nothing typed is lost.
      if (isConflict(error) && !editable) await refresh();
    } finally {
      setBusy(false);
    }
  };
  const saveReport = async (andSubmit: boolean) => {
    if (!head.reportDate) throw new Error(t("Enter a report date."));
    if (
      crew.some(c => !c.userId) ||
      equipment.some(e => !e.equipmentId) ||
      progress.some(p => !p.taskId)
    )
      throw new Error(
        t(
          "Choose a person, equipment or sequence on every line, or remove empty lines."
        )
      );
    const result = await save.mutateAsync({
      id: report?.id,
      expectedRevision: report?.revision,
      projectId,
      ...head,
      crew,
      equipment,
      progress,
      aiDraftId,
    });
    // The report is saved first, so a photo that fails to attach never costs the report. Each upload carries
    // its own operation id, so a retry cannot attach the same photo twice.
    const notAttached: string[] = [];
    for (const [i, photo] of draftPhotos.entries()) {
      setAttaching(`${i + 1} of ${draftPhotos.length}`);
      try {
        if (!canUpload) throw new Error("no upload access");
        await uploadPhoto.mutateAsync({
          operationId: photo.operationId,
          projectId,
          reportId: result.id,
          ...(await photoForReport(photo, photoLocation)),
        });
      } catch {
        notAttached.push(photo.name);
      }
    }
    setAttaching(null);
    if (draftPhotos.length) {
      setDraftPhotos([]);
      setPhotoLocation("");
      await utils.photos.invalidate();
      await utils.collab.documents.invalidate();
    }
    if (andSubmit)
      await submit.mutateAsync({
        id: result.id,
        expectedRevision: result.revision,
      });
    onSaved(result.id);
    if (notAttached.length)
      throw new Error(
        t(
          notAttached.length === 1
            ? "Report saved, but 1 photo did not attach ({names}). Add it under Photos & attachments."
            : "Report saved, but {n} photos did not attach ({names}). Add them under Photos & attachments.",
          { n: notAttached.length, names: notAttached.join(", ") }
        )
      );
  };
  const status = report?.status ?? "draft";
  return (
    <div className="space-y-4">
      {hasSavedCopy && (
        <Panel
          title={t("Older saved copy on this device")}
          bodyClassName="p-3 space-y-2"
        >
          <p className="text-xs text-muted-foreground">
            {t(
              "This device still holds a copy of this report saved by an earlier version of the app. Download it if you need anything from it, then delete it. The report on the server is not affected."
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void localAction("download")}
            >
              {t("Download saved copy")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void localAction("clear")}
            >
              {t("Delete saved copy")}
            </Button>
          </div>
        </Panel>
      )}
      {localNote && (
        <p role="status" className="text-xs">
          {localNote}
        </p>
      )}
      {prefilled && editable && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 border border-[var(--ks-rule)] bg-[var(--ks-bone)] px-3 py-2 text-xs"
        >
          <span>
            {t(
              prefilled.sequences === 1
                ? "Started from the {date} report: {crew} crew, {equipment} equipment, 1 open sequence. Check who is here and today's hours. Tons and pieces start at 0."
                : "Started from the {date} report: {crew} crew, {equipment} equipment, {n} open sequences. Check who is here and today's hours. Tons and pieces start at 0.",
              {
                date: fmtDate(prefilled.date),
                crew: prefilled.crew,
                equipment: prefilled.equipment,
                n: prefilled.sequences,
              }
            )}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={() => {
              setCrew([]);
              setEquipment([]);
              setProgress([]);
              setPrefilled(null);
            }}
          >
            {t("Start blank")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={reportTone(status)}>
          {t(status[0].toUpperCase() + status.slice(1))}
        </Pill>
        <span className="num text-xs text-muted-foreground">
          {t("{hours} crew · {tons} erected", {
            hours: fmtHours(
              crew.reduce((s, c) => s + c.stHours + c.otHours, 0)
            ),
            tons: fmtTons(progress.reduce((s, p) => s + p.tons, 0)),
          })}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {report && (
            <Button size="sm" variant="outline" asChild>
              <a
                href={`/print/daily/${report.id}`}
                target={PRINT_TAB}
                title={t("Prints the saved report; save edits first")}
              >
                {t("Print / PDF")}
              </a>
            </Button>
          )}
          {editable && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void perform(() => saveReport(false), t("Report saved."))
                }
              >
                {t("Save")}
              </Button>
              <Button size="sm" disabled={busy} onClick={checkThenSubmit}>
                {t("Submit")}
              </Button>
              <AlertDialog
                open={warnings.length > 0}
                onOpenChange={open => !open && setWarnings([])}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {t("Check before you submit")}
                    </AlertDialogTitle>
                    <AlertDialogDescription asChild>
                      <ul className="list-disc space-y-1 pl-5 text-left">
                        {warnings.map(w => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>
                      {t("Go back and fix")}
                    </AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() =>
                        void perform(
                          () => saveReport(true),
                          t("Report submitted for approval.")
                        )
                      }
                    >
                      {t("Submit anyway")}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
          {status === "submitted" && data?.canApprove && (
            <ConfirmButton
              title={t("Approve and post this report?")}
              body={t(
                "Approval posts ST / OT crew hours to approved time entries, equipment cost to this job, and erected tons / pieces to sequences. Review the field lines before posting."
              )}
              confirmLabel={t("Approve & post")}
              disabled={busy}
              onConfirm={() =>
                void perform(
                  () =>
                    approve.mutateAsync({
                      id: report!.id,
                      expectedRevision: report!.revision,
                    }),
                  t("Report approved. Hours and progress posted.")
                )
              }
            >
              {t("Approve")}
            </ConfirmButton>
          )}
          {status === "approved" && data?.canApprove && (
            <ConfirmButton
              title={t("Reopen approved report?")}
              body={t(
                "This reverses posted crew time and sequence progress. Invoiced hours cannot be reopened."
              )}
              disabled={busy}
              onConfirm={() =>
                void perform(
                  () =>
                    reopen.mutateAsync({
                      id: report!.id,
                      expectedRevision: report!.revision,
                    }),
                  t("Report reopened. Posted hours and progress reversed.")
                )
              }
            >
              {t("Reopen")}
            </ConfirmButton>
          )}
          {report && canCreate && ["draft", "rejected"].includes(status) && (
            <ConfirmButton
              destructive
              title={t("Delete this daily report?")}
              disabled={busy}
              onConfirm={() =>
                void perform(
                  () =>
                    remove.mutateAsync({
                      id: report.id,
                      expectedRevision: report.revision,
                    }),
                  t("Report deleted."),
                  true
                )
              }
            >
              {t("Delete")}
            </ConfirmButton>
          )}
        </div>
      </div>
      <div
        className={`border border-[var(--ks-rule)] px-3 py-2 text-xs ${status === "approved" ? "bg-[var(--ks-green-soft)]" : "bg-[var(--ks-bone)]"}`}
      >
        {status === "approved"
          ? t(
              "Posted to time entries and sequences · Approved by {who} {when}",
              {
                who: userName(report?.approvedBy),
                when: fmtDateTime(report?.approvedAt),
              }
            )
          : t(
              "Approval posts crew hours to time entries, equipment cost to the job, and tons / pieces erected to sequences. Draft and submitted reports do not post progress."
            )}
      </div>
      {report?.rejectReason && (
        <div className="border border-[color-mix(in_srgb,var(--ks-red)_35%,var(--ks-rule))] bg-[var(--ks-red-soft)] p-3">
          <div className="label-caps">{t("Returned for correction")}</div>
          <p className="mt-1 whitespace-pre-wrap">{report.rejectReason}</p>
        </div>
      )}
      {status === "submitted" && data?.canApprove && (
        <div className="flex gap-2">
          <Input
            aria-label={t("Reason for rejecting report")}
            value={reason}
            onChange={e => setReason(e.target.value)}
            maxLength={1000}
            placeholder={t("Reason for returning this report…")}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!reason.trim() || busy}
            onClick={() =>
              void perform(
                () =>
                  reject.mutateAsync({
                    id: report!.id,
                    reason: reason.trim(),
                    expectedRevision: report!.revision,
                  }),
                t("Report returned to foreman.")
              )
            }
          >
            {t("Reject with reason")}
          </Button>
        </div>
      )}
      <fieldset
        disabled={!editable || busy}
        className="grid gap-3 sm:grid-cols-4"
      >
        <Field label={t("Report date")}>
          <DateInput
            value={head.reportDate}
            onChange={v => setHead(h => ({ ...h, reportDate: v ?? "" }))}
          />
        </Field>
        <Field label={t("Foreman")}>
          <UserSelect
            value={head.foremanId}
            includePassive
            onChange={v => setHead(h => ({ ...h, foremanId: v }))}
          />
        </Field>
        <Field label={t("Weather")}>
          <Input
            value={head.weather}
            maxLength={128}
            onChange={e => setHead(h => ({ ...h, weather: e.target.value }))}
            placeholder={t("Clear, windy…")}
          />
        </Field>
        <Field label={t("Temperature")}>
          <Input
            value={head.temperature}
            maxLength={32}
            onChange={e =>
              setHead(h => ({ ...h, temperature: e.target.value }))
            }
            placeholder="85°F"
          />
        </Field>
        {editable && head.reportDate === today && (
          <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={siteWeather.isPending}
              onClick={() => void fillWeather(false)}
            >
              <CloudSun className="size-3.5" />
              {siteWeather.isPending
                ? t("Getting weather…")
                : t("Fill weather from the site")}
            </Button>
            {weatherNote && (
              <span role="status" className="text-xs text-muted-foreground">
                {weatherNote}
              </span>
            )}
          </div>
        )}
      </fieldset>
      {editable && (
        <DraftFromNotes
          projectId={projectId}
          reportId={report?.id ?? null}
          reportDate={head.reportDate || today}
          photos={draftPhotos}
          setPhotos={setDraftPhotos}
          location={photoLocation}
          setLocation={setPhotoLocation}
          canAttach={canUpload}
          attaching={attaching}
          onDraft={draft => {
            const { form, added } = mergeDraft(
              { head, crew, equipment, progress },
              draft
            );
            setHead(h => ({ ...h, ...form.head }));
            setCrew(form.crew);
            setEquipment(form.equipment);
            setProgress(form.progress);
            setAiDraftId(draft.draftId);
            return {
              checks: draft.checks,
              added,
              photosRead: draft.photosRead,
            };
          }}
        />
      )}
      {taskQuery.error && <ErrorState error={taskQuery.error} />}
      <ReportLines
        crew={crew}
        equipment={equipment}
        progress={progress}
        tasks={taskQuery.data?.tasks ?? []}
        editable={editable && !busy}
        posted={status === "approved"}
        onCrew={setCrew}
        onEquipment={setEquipment}
        onProgress={setProgress}
      />
      {!!data?.progress.some(p => p.productionEventId) && (
        <Panel
          title={t("Linked model production · read only")}
          bodyClassName="p-3 space-y-2"
        >
          {data.progress
            .filter(p => p.productionEventId)
            .map(p => (
              <p key={p.id}>
                Sequence #{p.taskId} · {p.pieces} pieces ·{" "}
                {p.tons > 0 ? fmtTons(p.tons) : t("Weight unknown")} · {p.note}
              </p>
            ))}
          <p className="text-xs">
            {t(
              "These quantities are preserved separately. Correct them through the production workflow; do not duplicate them in manual lines."
            )}
          </p>
        </Panel>
      )}
      <fieldset disabled={!editable || busy} className="space-y-3">
        <Field label={t("Work performed")}>
          <Textarea
            rows={4}
            maxLength={20000}
            value={head.workPerformed}
            onChange={e =>
              setHead(h => ({ ...h, workPerformed: e.target.value }))
            }
          />
        </Field>
        <Field label={t("Safety notes")}>
          <Textarea
            rows={3}
            maxLength={20000}
            value={head.safetyNotes}
            onChange={e =>
              setHead(h => ({ ...h, safetyNotes: e.target.value }))
            }
          />
        </Field>
        <Field label={t("Delay / standby notes")}>
          <Textarea
            rows={3}
            maxLength={20000}
            value={head.delayNotes}
            onChange={e => setHead(h => ({ ...h, delayNotes: e.target.value }))}
          />
        </Field>
      </fieldset>
      {report ? (
        <>
          <Panel title={t("Photos & attachments")} bodyClassName="p-3">
            <ReportAttachments
              projectId={projectId}
              reportId={report.id}
              canUpload={canUpload}
            />
          </Panel>
          <Panel title={t("Comments")} bodyClassName="p-3">
            <CommentsPanel entityType="dailyReport" entityId={report.id} />
          </Panel>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("Save the report to attach field photos and add comments.")}
        </p>
      )}
    </div>
  );
}
