import { confirmAction } from "@/components/ks/confirmAction";
import { DateInput } from "@/components/ks/Controls";
import { ErrorState, Field, Kpi, Loading, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { addDays, errMsg, fmtDate } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  addDay,
  manpowerByDay,
  manpowerByWeek,
  mondayOf,
  parseHeadcount,
} from "@shared/manpower";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  CircleCheck,
  Download,
  Loader2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  dow,
  downloadCsv,
  isTransient,
  monthDay,
  PickerButton,
  RETRY_AFTER_MS,
} from "./shared";

const cellKey = (projectId: number, day: string) => `${projectId}:${day}`;

/** One headcount box. Blank clears the day. */
function CountBox({
  value,
  label,
  disabled,
  position,
  onChange,
  onInvalid,
}: {
  value: number;
  label: string;
  disabled: boolean;
  position: string;
  onChange: (value: number) => void;
  onInvalid: (bad: boolean) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const bad = text !== null && parseHeadcount(text) === undefined;
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      aria-invalid={bad}
      data-count={position}
      disabled={disabled}
      value={text ?? (value ? String(value) : "")}
      onFocus={e => e.target.select()}
      onChange={e => {
        const parsed = parseHeadcount(e.target.value);
        setText(e.target.value);
        onInvalid(parsed === undefined);
        if (parsed !== undefined) onChange(parsed ?? 0);
      }}
      onBlur={() => {
        if (!bad) setText(null);
      }}
      onKeyDown={e => {
        const step: Record<string, [number, number]> = {
          ArrowDown: [1, 0],
          Enter: [1, 0],
          ArrowUp: [-1, 0],
        };
        const move = step[e.key];
        if (!move) return;
        const [row, column] = position.split(":").map(Number);
        const target = document.querySelector<HTMLInputElement>(
          `[data-count="${row + move[0]}:${column + move[1]}"]`
        );
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }}
      className={`num h-7 w-10 rounded border bg-[var(--ks-paper)] px-1 text-center text-[13px] outline-none focus:border-[var(--ks-accent-ink)] focus:ring-1 focus:ring-[var(--ks-accent-ink)] disabled:border-transparent disabled:bg-transparent disabled:text-[var(--ks-ink)] ${
        bad
          ? "border-[var(--ks-red)] text-[var(--ks-red)]"
          : "border-[var(--ks-rule)]"
      }`}
    />
  );
}

export function ManpowerBoard() {
  const { today, ref } = useRefData();
  const [picked, setPicked] = useState<string | null>(null);
  const start = picked ?? mondayOf(today);
  const utils = trpc.useUtils();
  const query = trpc.manpower.board.useQuery(
    { start },
    { enabled: !!ref, refetchOnWindowFocus: false }
  );
  const setOut = trpc.manpower.setOut.useMutation();
  const setRoles = trpc.manpower.setRoles.useMutation();
  const data = query.data;

  /** What the planner has typed and not saved: job:day -> headcount (0 clears). */
  const [draft, setDraft] = useState<Map<string, number>>(new Map());
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [generation, setGeneration] = useState(0);
  const [weekends, setWeekends] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const [roleDraft, setRoleDraft] = useState<Set<number> | null>(null);
  const [outPerson, setOutPerson] = useState<number | null>(null);
  const [outFrom, setOutFrom] = useState<string | null>(null);
  const [outTo, setOutTo] = useState<string | null>(null);
  const [outReason, setOutReason] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  /** Bumped after each save attempt so the next one is considered. */
  const [attempt, setAttempt] = useState(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const inFlight = useRef<Promise<boolean> | null>(null);
  /** The draft the server refused, as text: not sent again until it changes. */
  const refused = useRef<string | null>(null);

  const dirty = draft.size > 0;
  const draftSig = Array.from(draft)
    .map(([key, n]) => `${key}=${n}`)
    .sort()
    .join(";");

  /** Send the numbers typed so far. Resolves true when the server holds them. */
  function saveNow(): Promise<boolean> {
    if (inFlight.current) return inFlight.current.then(() => false);
    const sent = new Map(draftRef.current);
    if (!sent.size) return Promise.resolve(true);
    const sentSig = Array.from(sent)
      .map(([key, n]) => `${key}=${n}`)
      .sort()
      .join(";");
    setSaving(true);
    const run = (async () => {
      try {
        await utils.client.manpower.setNeeds.mutate({
          cells: Array.from(sent).map(([key, headcount]) => {
            const [projectId, day] = key.split(":");
            return {
              projectId: Number(projectId),
              day,
              headcount: headcount || null,
            };
          }),
        });
        // Show the stored numbers before dropping the typed ones, so no box flickers back.
        await utils.manpower.board.invalidate();
        refused.current = null;
        setSaveError(null);
        setSavedAt(new Date());
        // Keep anything typed while the save was on its way.
        setDraft(current => {
          const next = new Map(current);
          sent.forEach((value, key) => {
            if (next.get(key) === value) next.delete(key);
          });
          return next;
        });
        return true;
      } catch (error) {
        refused.current = sentSig;
        if (isTransient(error)) {
          // Not a refusal: the server could not be reached. Send it again shortly, unasked.
          setSaveError(
            "The server could not be reached. Your numbers are still on this screen; trying again every few seconds."
          );
          window.setTimeout(() => {
            if (refused.current === sentSig) refused.current = null;
            setAttempt(n => n + 1);
          }, RETRY_AFTER_MS);
          return false;
        }
        setSaveError(errMsg(error));
        return false;
      } finally {
        inFlight.current = null;
        setSaving(false);
        setAttempt(n => n + 1);
      }
    })();
    inFlight.current = run;
    return run;
  }
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;

  // Save by itself shortly after the last change. Nothing waits on a button.
  useEffect(() => {
    if (!dirty || invalid.size || inFlight.current) return;
    if (refused.current === draftSig) return;
    const timer = window.setTimeout(() => void saveRef.current(), 800);
    return () => window.clearTimeout(timer);
  }, [draftSig, dirty, invalid.size, attempt]);

  // Leaving: save at once when the tab is hidden or this screen goes away; warn if the browser
  // is closing with something the server does not have yet.
  const pendingRef = useRef(false);
  pendingRef.current = dirty && !invalid.size && refused.current !== draftSig;
  const unsavedRef = useRef(false);
  unsavedRef.current = dirty || saving;
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden" && pendingRef.current)
        void saveRef.current();
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (!unsavedRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("beforeunload", warn);
      if (pendingRef.current) void saveRef.current();
    };
  }, []);

  const view = useMemo(() => {
    if (!data) return null;
    const saved = new Map(
      data.needs.map(n => [cellKey(n.projectId, n.day), n.headcount])
    );
    const value = (projectId: number, day: string) =>
      draft.get(cellKey(projectId, day)) ??
      saved.get(cellKey(projectId, day)) ??
      0;
    const needs = data.projects.flatMap(p =>
      data.days
        .map(day => ({ projectId: p.id, day, headcount: value(p.id, day) }))
        .filter(n => n.headcount > 0)
    );
    const days = manpowerByDay({
      days: data.days,
      pool: data.pool.map(p => p.id),
      outs: data.outs,
      needs,
      otherRequired: data.otherRequired,
    });
    const worked = new Map(
      data.worked.map(w => [cellKey(w.projectId, w.day), w.people])
    );
    // Weekend columns appear when asked for, or when something is planned or worked on one.
    const busy = new Set([
      ...needs.map(n => n.day),
      ...data.worked.map(w => w.day),
      ...Object.keys(data.otherRequired),
    ]);
    const columns = data.days
      .map((day, index) => ({ day, index, work: data.workDays[index] }))
      .filter(c => c.work || weekends || busy.has(c.day));
    return { saved, value, days, weeks: manpowerByWeek(days), worked, columns };
  }, [data, draft, weekends]);

  async function move(weeks: number | null) {
    if (inFlight.current) await inFlight.current;
    if (draftRef.current.size) {
      const question = invalid.size
        ? "Some numbers are not saved because of the boxes outlined in red. Move on without them?"
        : (await saveNow())
          ? null
          : "The last changes could not be saved. Move on without them?";
      if (
        question &&
        !(await confirmAction({
          title: "Move on with unsaved numbers?",
          body: question,
          confirmLabel: "Move on without saving",
        }))
      )
        return;
    }
    setDraft(new Map());
    setInvalid(new Set());
    setSaveError(null);
    refused.current = null;
    setGeneration(n => n + 1);
    setPicked(weeks === null ? null : addDays(start, weeks * 7));
  }
  const setCell = (projectId: number, day: string, headcount: number) =>
    setDraft(current => {
      const next = new Map(current);
      const key = cellKey(projectId, day);
      if ((view?.saved.get(key) ?? 0) === headcount) next.delete(key);
      else next.set(key, headcount);
      return next;
    });
  const flag = (cell: string, bad: boolean) =>
    setInvalid(current => {
      if (current.has(cell) === bad) return current;
      const next = new Set(current);
      if (bad) next.add(cell);
      else next.delete(cell);
      return next;
    });

  /** Carry the first working day's number across the rest of that week's working days. */
  function fillWeek(projectId: number, weekIndex: number) {
    if (!data || !view) return;
    const days = data.days
      .slice(weekIndex * 7, weekIndex * 7 + 7)
      .filter((day, i) => data.workDays[weekIndex * 7 + i] && day >= today);
    if (!days.length) return;
    const first = view.value(projectId, days[0]);
    if (!first)
      return void toast.message(
        `Type the number for ${dow(days[0])} ${monthDay(days[0])} first, then fill the week from it.`
      );
    for (const day of days.slice(1)) setCell(projectId, day, first);
    setGeneration(n => n + 1);
  }

  async function markOut() {
    if (!outPerson || !outFrom) return;
    const last = outTo && outTo >= outFrom ? outTo : outFrom;
    const days: string[] = [];
    for (
      let day = outFrom;
      day <= last && days.length < 31;
      day = addDay(day, 1)
    )
      days.push(day);
    try {
      await setOut.mutateAsync({
        userId: outPerson,
        days,
        out: true,
        reason: outReason.trim() || undefined,
      });
      await utils.manpower.board.invalidate();
      setOutPerson(null);
      setOutFrom(null);
      setOutTo(null);
      setOutReason("");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  function exportCsv() {
    if (!data || !view) return;
    const label = (day: string) => `${dow(day)} ${monthDay(day)}`;
    const byDay = new Map(view.days.map(d => [d.day, d]));
    const cols = view.columns.map(c => c.day);
    downloadCsv(`manpower-look-ahead-${data.days[0]}.csv`, [
      ["", ...cols.map(label)],
      ["Available", ...cols.map(day => byDay.get(day)!.available)],
      ...data.projects.map(p => [
        `${p.code ?? ""} ${p.name}`.trim(),
        ...cols.map(day => view.value(p.id, day) || ""),
      ]),
      ...(Object.keys(data.otherRequired).length
        ? [["Other jobs", ...cols.map(day => data.otherRequired[day] ?? "")]]
        : []),
      ["Required", ...cols.map(day => byDay.get(day)!.required)],
      ["Remaining", ...cols.map(day => byDay.get(day)!.remaining)],
    ]);
  }

  if (query.isLoading || !ref) return <Loading />;
  if (query.error) return <ErrorState error={query.error} />;
  if (!data || !view) return null;

  const counted = data.roles.filter(r => r.counted);
  const shortDays = view.days.filter(d => d.short);
  const worst = shortDays.reduce<(typeof shortDays)[number] | null>(
    (w, d) => (!w || d.remaining < w.remaining ? d : w),
    null
  );
  const peak = Math.max(0, ...view.days.map(d => d.required));
  const byDay = new Map(view.days.map(d => [d.day, d]));
  const weekSpans = [0, 1, 2].map(week => ({
    week,
    start: data.days[week * 7],
    columns: view.columns.filter(c => Math.floor(c.index / 7) === week),
  }));
  const hasOther = Object.keys(data.otherRequired).length > 0;
  const editingRoles = roleDraft ?? new Set(counted.map(r => r.id));
  const outsByPerson = data.pool
    .map(person => ({
      person,
      days: data.outs
        .filter(o => o.userId === person.id)
        .sort((a, b) => a.day.localeCompare(b.day)),
    }))
    .filter(x => x.days.length);

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label="Earlier"
          onClick={() => void move(-1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <span className="num text-sm font-medium">
          {fmtDate(data.days[0])} – {fmtDate(data.days[20])}
        </span>
        <Button
          variant="outline"
          size="icon"
          aria-label="Later"
          onClick={() => void move(1)}
        >
          <ChevronRight className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={start === mondayOf(today)}
          onClick={() => void move(null)}
        >
          This week
        </Button>
        <label className="ml-2 flex items-center gap-2 text-sm">
          <Checkbox
            checked={weekends}
            onCheckedChange={value => setWeekends(value === true)}
          />
          Show weekends
        </label>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={exportCsv}
        >
          <Download className="size-4" />
          Export (CSV)
        </Button>
      </div>

      <div
        role="status"
        aria-live="polite"
        data-save-state={
          invalid.size
            ? "blocked"
            : saveError
              ? "error"
              : dirty || saving
                ? "saving"
                : "saved"
        }
        className={`flex flex-wrap items-center gap-3 rounded border px-3 py-2 text-sm ${
          invalid.size || saveError
            ? "border-[var(--ks-red)] bg-[var(--ks-red-soft)]"
            : "border-[var(--ks-rule)] bg-[var(--ks-surface)]"
        }`}
      >
        {invalid.size ? (
          <span className="font-medium text-[var(--ks-red)]">
            Not saved yet: fix the boxes outlined in red. Whole numbers from 0
            to 500.
          </span>
        ) : saveError ? (
          <>
            <span className="min-w-0 flex-1 font-medium text-[var(--ks-red)]">
              Not saved. {saveError}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                refused.current = null;
                void saveNow();
              }}
            >
              Try again
            </Button>
          </>
        ) : dirty || saving ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Saving…
          </span>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <CircleCheck className="size-4 text-[var(--ks-green)]" />
            <span className="font-semibold">
              Everything on this screen is saved.
            </span>
            <span className="text-muted-foreground">
              Numbers save by themselves as you type
              {savedAt
                ? `. Last saved ${savedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
                : "."}
            </span>
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Kpi
          label="Field manpower in the register"
          value={data.pool.length}
          sub={
            counted.length
              ? counted.map(r => r.name).join(", ")
              : "No job roles are counted yet"
          }
        />
        <Kpi
          label="Days short in these 3 weeks"
          value={shortDays.length}
          tone={shortDays.length ? "red" : "green"}
          sub={
            shortDays.length
              ? "Jobs need more people than are available"
              : "Every planned day is covered"
          }
        />
        <Kpi
          label="Worst shortage"
          value={worst ? `${-worst.remaining} short` : "None"}
          tone={worst ? "red" : "green"}
          sub={worst ? `${dow(worst.day)} ${fmtDate(worst.day)}` : undefined}
        />
        <Kpi label="Most people needed in one day" value={peak} />
      </div>

      {(!counted.length || rolesOpen) && (
        <Panel
          title="Which job roles count as field manpower"
          actions={
            counted.length ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRolesOpen(false);
                  setRoleDraft(null);
                }}
              >
                Close
              </Button>
            ) : undefined
          }
        >
          <div className="space-y-3 p-4">
            <p className="text-sm text-muted-foreground">
              Available people are counted straight from the People register:
              everyone active whose job role is ticked here. Change a person's
              role or status in Admin, People and this count follows.
            </p>
            {data.canConfigure ? (
              <>
                <div className="grid gap-2 sm:grid-cols-3">
                  {data.roles
                    .filter(r => r.isActive || r.counted)
                    .map(role => (
                      <label
                        key={role.id}
                        className="flex items-center gap-2 text-sm"
                      >
                        <Checkbox
                          checked={editingRoles.has(role.id)}
                          disabled={setRoles.isPending}
                          onCheckedChange={async value => {
                            const next = new Set(editingRoles);
                            if (value === true) next.add(role.id);
                            else next.delete(role.id);
                            setRoleDraft(next);
                            // Stay open while roles are being chosen; Close puts it away.
                            setRolesOpen(true);
                            try {
                              await setRoles.mutateAsync({
                                roleIds: Array.from(next),
                              });
                              await utils.manpower.board.invalidate();
                              toast.success(
                                `${role.name} ${value === true ? "now counts" : "no longer counts"} as available. Saved.`
                              );
                            } catch (error) {
                              toast.error(errMsg(error));
                            } finally {
                              setRoleDraft(null);
                            }
                          }}
                        />
                        {role.name}
                      </label>
                    ))}
                </div>
                {!data.roles.length && (
                  <p className="text-sm">
                    No job roles exist yet. Add them in Admin, Job roles &amp;
                    rates, then give each person a role in Admin, People.
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  Each tick saves as you make it.
                </p>
              </>
            ) : (
              <p className="text-sm font-medium">
                {counted.length
                  ? "Only an administrator can change which roles count."
                  : "No roles are counted yet, so nobody shows as available. Ask an administrator to choose the roles here."}
              </p>
            )}
          </div>
        </Panel>
      )}

      <Panel
        title="Required per job, per day"
        actions={
          <span className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>
              Type how many people each job needs. <b>»</b> carries a week's
              first number across the week.
            </span>
            {counted.length > 0 && data.canConfigure && !rolesOpen && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setRolesOpen(true)}
              >
                Counted roles
              </Button>
            )}
          </span>
        }
      >
        <div className="overflow-x-auto">
          <table className="ks-table">
            <thead>
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-[2] min-w-[230px] bg-[var(--ks-surface)]"
                >
                  Job
                </th>
                {weekSpans.map(span => (
                  <th
                    key={span.week}
                    colSpan={span.columns.length + 1}
                    className="border-l border-[var(--ks-rule)] text-center"
                  >
                    Week of {fmtDate(span.start)}
                    {view.weeks[span.week].shortDays > 0 && (
                      <span className="ml-2 font-semibold text-[var(--ks-red)]">
                        {view.weeks[span.week].shortDays} day
                        {view.weeks[span.week].shortDays === 1 ? "" : "s"} short
                      </span>
                    )}
                  </th>
                ))}
              </tr>
              <tr>
                {weekSpans.flatMap(span => [
                  <th
                    key={`fill-${span.week}`}
                    className="w-7 border-l border-[var(--ks-rule)] px-0"
                  />,
                  ...span.columns.map(c => (
                    <th
                      key={c.day}
                      className={`px-1 text-center ${c.day === today ? "font-semibold text-[var(--ks-ink)]" : ""} ${c.work ? "" : "bg-[var(--ks-gray-soft)]"}`}
                    >
                      <div>{dow(c.day)}</div>
                      <div className="num text-xs font-normal">
                        {monthDay(c.day)}
                      </div>
                    </th>
                  )),
                ])}
              </tr>
            </thead>
            <tbody>
              <tr className="bg-[var(--ks-surface)]">
                <td className="sticky left-0 z-[1] bg-[var(--ks-surface)] font-semibold">
                  Available
                  <div className="text-xs font-normal text-muted-foreground">
                    In the register, less anyone marked out
                  </div>
                </td>
                {weekSpans.flatMap(span => [
                  <td
                    key={`a-${span.week}`}
                    className="border-l border-[var(--ks-rule)] px-0"
                  />,
                  ...span.columns.map(c => {
                    const d = byDay.get(c.day)!;
                    return (
                      <td
                        key={c.day}
                        className="num px-1 text-center font-semibold"
                      >
                        {d.available}
                        {d.out > 0 && (
                          <div className="text-xs font-normal text-muted-foreground">
                            {d.out} out
                          </div>
                        )}
                      </td>
                    );
                  }),
                ])}
              </tr>
              {data.projects.map((job, rowIndex) => (
                <tr key={`${generation}:${job.id}`}>
                  <td className="sticky left-0 z-[1] bg-[var(--ks-paper)]">
                    <div className="font-medium">
                      {job.code ? `${job.code} · ` : ""}
                      {job.name}
                    </div>
                    {!job.canEdit && (
                      <div className="text-xs text-muted-foreground">
                        {job.open
                          ? "View only: planned by its project manager"
                          : "Not active"}
                      </div>
                    )}
                  </td>
                  {weekSpans.flatMap(span => [
                    <td
                      key={`f-${span.week}`}
                      className="border-l border-[var(--ks-rule)] px-0 text-center"
                    >
                      {job.canEdit && (
                        <button
                          type="button"
                          className="rounded p-0.5 text-[var(--ks-muted)] hover:bg-[var(--ks-gray-soft)] hover:text-[var(--ks-ink)] disabled:opacity-40"
                          aria-label={`Fill the week of ${fmtDate(span.start)} for ${job.name} from its first day`}
                          title="Carry this week's first number across the rest of its working days"
                          onClick={() => fillWeek(job.id, span.week)}
                        >
                          <ChevronsRight className="size-3.5" />
                        </button>
                      )}
                    </td>,
                    ...span.columns.map(c => {
                      const past = c.day < today;
                      const worked = view.worked.get(cellKey(job.id, c.day));
                      const changed = draft.has(cellKey(job.id, c.day));
                      return (
                        <td
                          key={c.day}
                          className={`px-1 text-center align-top ${c.work ? "" : "bg-[var(--ks-gray-soft)]"} ${changed ? "bg-[var(--ks-amber-soft)]" : ""}`}
                        >
                          <CountBox
                            value={view.value(job.id, c.day)}
                            position={`${rowIndex}:${c.index}`}
                            label={`${job.name}, people needed ${dow(c.day)} ${monthDay(c.day)}`}
                            disabled={!job.canEdit || past}
                            onChange={value => setCell(job.id, c.day, value)}
                            onInvalid={bad => flag(cellKey(job.id, c.day), bad)}
                          />
                          {worked !== undefined && (
                            <div
                              className="num text-xs text-[var(--ks-blue)]"
                              title="People with recorded hours on this job that day"
                            >
                              {worked} with hours
                            </div>
                          )}
                        </td>
                      );
                    }),
                  ])}
                </tr>
              ))}
              {!data.projects.length && (
                <tr>
                  <td colSpan={99} className="text-sm text-muted-foreground">
                    No active jobs you can see. Jobs appear here once they are
                    active.
                  </td>
                </tr>
              )}
              {hasOther && (
                <tr>
                  <td className="sticky left-0 z-[1] bg-[var(--ks-paper)]">
                    <div className="font-medium">Other jobs</div>
                    <div className="text-xs text-muted-foreground">
                      Planned by other managers; drawn from the same people
                    </div>
                  </td>
                  {weekSpans.flatMap(span => [
                    <td
                      key={`o-${span.week}`}
                      className="border-l border-[var(--ks-rule)] px-0"
                    />,
                    ...span.columns.map(c => (
                      <td key={c.day} className="num px-1 text-center">
                        {data.otherRequired[c.day] ?? ""}
                      </td>
                    )),
                  ])}
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="bg-[var(--ks-surface)] text-[13px] font-semibold">
                <td className="sticky left-0 z-[1] bg-[var(--ks-surface)] px-3 py-2">
                  Required, all jobs
                </td>
                {weekSpans.flatMap(span => [
                  <td
                    key={`r-${span.week}`}
                    className="border-l border-[var(--ks-rule)] px-0"
                  />,
                  ...span.columns.map(c => (
                    <td key={c.day} className="num px-1 py-2 text-center">
                      {byDay.get(c.day)!.required || ""}
                    </td>
                  )),
                ])}
              </tr>
              <tr className="text-[13px] font-semibold">
                <td className="sticky left-0 z-[1] bg-[var(--ks-paper)] px-3 py-2">
                  Remaining
                  <div className="text-xs font-normal text-muted-foreground">
                    Available less required. Red is a shortage.
                  </div>
                </td>
                {weekSpans.flatMap(span => [
                  <td
                    key={`m-${span.week}`}
                    className="border-l border-[var(--ks-rule)] px-0"
                  />,
                  ...span.columns.map(c => {
                    const d = byDay.get(c.day)!;
                    return (
                      <td
                        key={c.day}
                        className={`num px-1 py-2 text-center ${
                          d.short
                            ? "bg-[var(--ks-red-soft)] text-[var(--ks-red)]"
                            : d.required
                              ? "bg-[var(--ks-green-soft)] text-[var(--ks-green)]"
                              : "text-muted-foreground"
                        }`}
                      >
                        {d.short ? `${d.remaining}` : d.remaining}
                        {d.short && (
                          <div className="text-xs font-medium">short</div>
                        )}
                      </td>
                    );
                  }),
                ])}
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title={`People out, ${fmtDate(data.days[0])} – ${fmtDate(data.days[20])}`}
        >
          <div className="space-y-3 p-4">
            {data.canMarkOut && data.pool.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Person">
                  <PickerButton
                    label={
                      data.pool.find(p => p.id === outPerson)?.name ??
                      "Choose a person"
                    }
                    placeholder="Search field manpower…"
                    empty="No one matches."
                    icon={null}
                    options={data.pool.map(p => ({
                      value: p.id,
                      label: p.name,
                      hint: p.role,
                    }))}
                    onPick={setOutPerson}
                  />
                </Field>
                <Field label="First day out" className="w-40">
                  <DateInput value={outFrom} onChange={setOutFrom} />
                </Field>
                <Field label="Last day out" className="w-40">
                  <DateInput value={outTo} onChange={setOutTo} />
                </Field>
                <Field label="Reason (optional)" className="w-44">
                  <input
                    value={outReason}
                    maxLength={120}
                    onChange={e => setOutReason(e.target.value)}
                    placeholder="Vacation, training…"
                    className="h-9 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm outline-none focus:border-[var(--ks-accent-ink)]"
                  />
                </Field>
                <Button
                  size="sm"
                  disabled={!outPerson || !outFrom || setOut.isPending}
                  onClick={markOut}
                >
                  Mark out
                </Button>
              </div>
            )}
            {outsByPerson.length ? (
              <ul className="divide-y divide-[var(--ks-rule-soft)] text-sm">
                {outsByPerson.map(({ person, days }) => (
                  <li
                    key={person.id}
                    className="flex flex-wrap items-center gap-2 py-2"
                  >
                    <span className="w-44 font-medium">{person.name}</span>
                    {days.map(o => (
                      <span
                        key={o.day}
                        className="num inline-flex items-center gap-1 rounded bg-[var(--ks-gray-soft)] px-1.5 py-0.5 text-xs"
                        title={o.reason ?? undefined}
                      >
                        {dow(o.day)} {monthDay(o.day)}
                        {data.canMarkOut && (
                          <button
                            type="button"
                            aria-label={`${person.name} is back ${dow(o.day)} ${monthDay(o.day)}`}
                            disabled={setOut.isPending}
                            onClick={async () => {
                              try {
                                await setOut.mutateAsync({
                                  userId: person.id,
                                  days: [o.day],
                                  out: false,
                                });
                                await utils.manpower.board.invalidate();
                              } catch (error) {
                                toast.error(errMsg(error));
                              }
                            }}
                          >
                            <X className="size-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Nobody is marked out in these three weeks.
              </p>
            )}
          </div>
        </Panel>
        <Panel title={`Who is counted (${data.pool.length})`}>
          <div className="max-h-72 overflow-y-auto p-4 text-sm">
            {data.pool.length ? (
              <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                {data.pool.map(p => (
                  <li key={p.id} className="flex min-w-0 items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="max-w-[55%] truncate text-xs text-muted-foreground">
                      {p.role}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                Nobody yet. People count once a job role is ticked above and
                they are active in the register with that role.
              </p>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
