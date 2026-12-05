import { confirmAction } from "@/components/ks/confirmAction";
import { ErrorState, Kpi, Loading, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { WeekPicker } from "@/features/time/shared";
import { addDays, errMsg, fmtDate, fmtMoney, weekStart } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  entriesToLines,
  MAX_DAY_HOURS,
  parseHours,
  round2,
  type CrewLine,
} from "@shared/crewHours";
import {
  CircleCheck,
  Copy,
  Download,
  Loader2,
  LockKeyhole,
  Trash2,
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

type Row = CrewLine & { key: string };
const keyOf = (userId: number, projectId: number) => `${userId}:${projectId}`;
const zeros = () => [0, 0, 0, 0, 0, 0, 0];
const total = (values: number[]) => round2(values.reduce((n, v) => n + v, 0));
const SOURCE: Record<string, string> = {
  daily_report: "daily report",
  timesheet: "own timesheet",
  api: "API",
  crew: "crew hours",
};

/** What the rows would store, assignments with no hours included: tells whether anything is unsaved. */
const signature = (rows: Row[]) =>
  rows
    .map(r => `${r.key}|${r.st.join(",")}|${r.ot.join(",")}`)
    .sort()
    .join(";");

type SaveStatus =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "error"; message: string; conflict: boolean };
/** How long after the last keystroke the week is saved. */
const SAVE_AFTER_MS = 800;
/**
 * The save on its way to the server, if any. Kept outside the component so a save started while
 * leaving the screen is still known when the screen is opened again a moment later.
 */
let inFlight: Promise<boolean> | null = null;

/** One hours box. Blank is zero; anything that is not a quarter-hour figure up to 24 is refused. */
function HoursBox({
  value,
  label,
  disabled,
  over,
  position,
  onChange,
  onInvalid,
}: {
  value: number;
  label: string;
  disabled: boolean;
  over: boolean;
  /** row:column:kind, for arrow-key movement. */
  position: string;
  onChange: (value: number) => void;
  onInvalid: (bad: boolean) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const bad = text !== null && parseHours(text) === undefined;
  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      aria-invalid={bad || over}
      data-cell={position}
      disabled={disabled}
      value={text ?? (value ? String(value) : "")}
      onFocus={e => e.target.select()}
      onChange={e => {
        const next = e.target.value;
        const parsed = parseHours(next);
        setText(next);
        onInvalid(parsed === undefined);
        if (parsed !== undefined) onChange(parsed);
      }}
      onBlur={() => {
        if (!bad) setText(null);
      }}
      onKeyDown={e => {
        const move =
          e.key === "ArrowDown" || e.key === "Enter"
            ? [1, 0]
            : e.key === "ArrowUp"
              ? [-1, 0]
              : null;
        if (!move) return;
        const [row, column, kind] = position.split(":");
        const target = document.querySelector<HTMLInputElement>(
          `[data-cell="${Number(row) + move[0]}:${column}:${kind}"]`
        );
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }}
      className={`num h-7 w-11 rounded border bg-[var(--ks-paper)] px-1 text-right text-[13px] outline-none focus:border-[var(--ks-accent-ink)] focus:ring-1 focus:ring-[var(--ks-accent-ink)] disabled:bg-[var(--ks-gray-soft)] disabled:text-[var(--ks-muted)] ${
        bad || over
          ? "border-[var(--ks-red)] text-[var(--ks-red)]"
          : "border-[var(--ks-rule)]"
      }`}
    />
  );
}

export function CrewHours() {
  const { today, ref } = useRefData();
  const [picked, setPicked] = useState<string | null>(null);
  const start = picked ?? weekStart(today);
  const utils = trpc.useUtils();
  const query = trpc.crew.week.useQuery(
    { weekStart: start },
    { enabled: !!ref, refetchOnWindowFocus: false, staleTime: 0 }
  );
  const data = query.data;

  const [rows, setRows] = useState<Row[]>([]);
  const [extraJobs, setExtraJobs] = useState<number[]>([]);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  /** Bumped whenever the rows are replaced wholesale, so half-typed boxes do not survive it. */
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  /** The week whose rows are on screen. Until it matches the picked week, nothing is shown or saved. */
  const [adoptedWeek, setAdoptedWeek] = useState("");
  /** What the server holds, as a signature of rows. Differs from the screen = something to save. */
  const [savedSig, setSavedSig] = useState("");
  /** Bumped after each save attempt so the next one is considered. */
  const [attempt, setAttempt] = useState(0);
  const fingerprint = useRef("");
  /** A signature the server refused: not sent again until the rows change. */
  const refused = useRef<string | null>(null);
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;
  const savedSigRef = useRef("");
  savedSigRef.current = savedSig;

  /** Rows as stored: one per worker per job assigned or with hours this week, from any source. */
  const stored = useMemo<Row[]>(() => {
    if (!data) return [];
    const crew = entriesToLines(
      data.entries.filter(e => e.source === "crew"),
      data.days,
      data.codes
    ).map(line => ({ ...line, key: keyOf(line.userId, line.projectId) }));
    const have = new Set(crew.map(r => r.key));
    for (const e of [...data.roster, ...data.entries]) {
      const key = keyOf(e.userId, e.projectId);
      if (have.has(key)) continue;
      have.add(key);
      crew.push({
        key,
        userId: e.userId,
        projectId: e.projectId,
        st: zeros(),
        ot: zeros(),
      });
    }
    return crew;
  }, [data]);

  // Take the server's week once, when a fresh copy arrives for the week picked. After that the
  // screen is the truth and saves itself; a later refresh never replaces what is being typed.
  // A copy from before a save that is still on its way is not fresh: wait for the save.
  useEffect(() => {
    if (!data || data.days[0] !== start || adoptedWeek === start) return;
    if (query.isFetching) return;
    if (inFlight) {
      let live = true;
      void inFlight.finally(() => {
        if (live) void utils.crew.week.invalidate();
      });
      return () => {
        live = false;
      };
    }
    fingerprint.current = data.fingerprint;
    refused.current = null;
    setRows(stored);
    setSavedSig(signature(stored));
    setExtraJobs([]);
    setInvalid(new Set());
    setStatus({ kind: "idle" });
    setGeneration(n => n + 1);
    setAdoptedWeek(start);
  }, [data, start, stored, adoptedWeek, query.isFetching, utils]);

  const view = useMemo(() => {
    if (!data) return null;
    const worker = new Map(data.workers.map(w => [w.id, w]));
    const job = new Map(data.projects.map(p => [p.id, p]));
    // Hours this screen may not change, by worker, job and day: other sources, locked, invoiced.
    const other = new Map<string, { hours: number; sources: Set<string> }>();
    const held = new Set<string>();
    for (const e of data.entries) {
      const di = data.days.indexOf(e.entryDate);
      if (e.source === "crew") {
        if (!e.editable)
          held.add(
            `${e.userId}:${e.projectId}:${di}:${e.timeCodeId === data.codes.overtimeId ? "ot" : "st"}`
          );
        continue;
      }
      const key = `${e.userId}:${e.projectId}:${di}`;
      const cell = other.get(key) ?? { hours: 0, sources: new Set<string>() };
      cell.hours = round2(cell.hours + e.hours);
      cell.sources.add(SOURCE[e.source] ?? e.source);
      other.set(key, cell);
    }
    // Everything recorded for a worker on a day, on any job, for the 24-hour limit.
    const dayTotal = new Map<string, number>();
    const add = (userId: number, di: number, hours: number) => {
      const key = `${userId}:${di}`;
      dayTotal.set(key, round2((dayTotal.get(key) ?? 0) + hours));
    };
    for (const r of rows)
      for (let di = 0; di < 7; di++) add(r.userId, di, r.st[di] + r.ot[di]);
    other.forEach((cell, key) => {
      const [userId, , di] = key.split(":");
      add(Number(userId), Number(di), cell.hours);
    });
    for (const e of data.elsewhere)
      add(e.userId, data.days.indexOf(e.day), e.hours);
    const over = new Set<string>();
    dayTotal.forEach((hours, key) => {
      if (hours > MAX_DAY_HOURS) over.add(key);
    });
    const locked = data.days.map(
      day => !!data.timeLockedThrough && day <= data.timeLockedThrough
    );
    const jobIds = Array.from(
      new Set([...rows.map(r => r.projectId), ...extraJobs])
    ).sort((a, b) =>
      `${job.get(a)?.code ?? ""} ${job.get(a)?.name ?? ""}`.localeCompare(
        `${job.get(b)?.code ?? ""} ${job.get(b)?.name ?? ""}`
      )
    );
    return { worker, job, other, held, dayTotal, over, locked, jobIds };
  }, [data, rows, extraJobs]);

  const setCell = (key: string, kind: "st" | "ot", di: number, value: number) =>
    setRows(current =>
      current.map(r =>
        r.key === key
          ? { ...r, [kind]: r[kind].map((h, i) => (i === di ? value : h)) }
          : r
      )
    );
  const flag = (cell: string, bad: boolean) =>
    setInvalid(current => {
      if (current.has(cell) === bad) return current;
      const next = new Set(current);
      if (bad) next.add(cell);
      else next.delete(cell);
      return next;
    });

  async function copyLastWeek(withHours: boolean) {
    if (!data || !view) return;
    try {
      const last = await utils.crew.week.fetch({
        weekStart: addDays(start, -7),
      });
      const lines = entriesToLines(
        last.entries.filter(e => e.source === "crew"),
        last.days,
        last.codes
      );
      const have = new Set(rows.map(r => r.key));
      const added: Row[] = [];
      for (const line of lines) {
        const key = keyOf(line.userId, line.projectId);
        if (have.has(key)) continue;
        if (!view.job.get(line.projectId)?.open) continue;
        if (!view.worker.get(line.userId)?.active) continue;
        added.push({
          key,
          userId: line.userId,
          projectId: line.projectId,
          // Locked days stay empty: they could not be saved.
          st: withHours
            ? line.st.map((h, i) => (view.locked[i] ? 0 : h))
            : zeros(),
          ot: withHours
            ? line.ot.map((h, i) => (view.locked[i] ? 0 : h))
            : zeros(),
        });
      }
      if (!added.length)
        return void toast.message(
          lines.length
            ? "Everyone from last week is already on this week."
            : "No crew hours were entered last week."
        );
      setRows(current => [...current, ...added]);
      toast.success(
        `${added.length} line${added.length === 1 ? "" : "s"} copied from last week${withHours ? ", with hours. Check them: they save as shown." : ". Enter this week's hours."}`
      );
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  const adopted = !!data && adoptedWeek === start && data.days[0] === start;
  const sig = signature(rows);
  const dirty = adopted && sig !== savedSig;
  const blocked = invalid.size > 0 || (view?.over.size ?? 0) > 0;

  /** Send the rows on screen. Resolves true when the server holds them. */
  function saveNow(): Promise<boolean> {
    if (inFlight) return inFlight.then(() => false);
    const snapshot = rowsRef.current;
    const sent = signature(snapshot);
    setStatus({ kind: "saving" });
    const run = (async () => {
      try {
        const result = await utils.client.crew.saveWeek.mutate({
          weekStart: start,
          fingerprint: fingerprint.current,
          lines: snapshot.map(({ userId, projectId, st, ot }) => ({
            userId,
            projectId,
            st,
            ot,
          })),
        });
        fingerprint.current = result.fingerprint;
        refused.current = null;
        setSavedSig(sent);
        savedSigRef.current = sent;
        setStatus({ kind: "saved", at: new Date() });
        return true;
      } catch (error) {
        const message = errMsg(error);
        refused.current = sent;
        if (isTransient(error)) {
          // Not a refusal: the server could not be reached. Send it again shortly, unasked.
          setStatus({
            kind: "error",
            message:
              "The server could not be reached. Your entries are still on this screen; trying again every few seconds.",
            conflict: false,
          });
          window.setTimeout(() => {
            if (refused.current === sent) refused.current = null;
            setAttempt(n => n + 1);
          }, RETRY_AFTER_MS);
          return false;
        }
        setStatus({
          kind: "error",
          message,
          conflict: /changed by someone else/i.test(message),
        });
        return false;
      } finally {
        inFlight = null;
        setAttempt(n => n + 1);
        // Refresh what sits around the hours (cost, other sources, history, look-ahead). The rows
        // on screen are not replaced by it.
        void utils.crew.week.invalidate();
        void utils.crew.history.invalidate();
        void utils.manpower.board.invalidate();
      }
    })();
    inFlight = run;
    return run;
  }
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;

  // Save by itself shortly after the last change. Nothing waits on a button.
  useEffect(() => {
    if (!dirty || blocked || inFlight || refused.current === sig) return;
    const timer = window.setTimeout(
      () => void saveRef.current(),
      SAVE_AFTER_MS
    );
    return () => window.clearTimeout(timer);
  }, [sig, dirty, blocked, attempt]);

  // Leaving: save at once when the tab is hidden or this screen goes away; warn if the browser
  // is closing with something the server does not have yet.
  const pendingRef = useRef(false);
  pendingRef.current = dirty && !blocked && refused.current !== sig;
  const unsavedRef = useRef(false);
  unsavedRef.current = dirty || status.kind === "saving";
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

  async function changeWeek(value: string) {
    if (value === start) return;
    if (inFlight) await inFlight;
    if (adopted && signature(rowsRef.current) !== savedSigRef.current) {
      const question = blocked
        ? "Some hours are not saved because of the boxes outlined in red. Leave this week without them?"
        : (await saveNow())
          ? null
          : "The last changes could not be saved. Leave this week without them?";
      if (
        question &&
        !(await confirmAction({
          title: "Leave this week with unsaved hours?",
          body: question,
          confirmLabel: "Leave without saving",
        }))
      )
        return;
    }
    setPicked(value);
  }

  /** Throw away what is on screen and show what the server holds. */
  async function reload() {
    await utils.crew.week.invalidate();
    setAdoptedWeek("");
  }

  function exportCsv() {
    if (!data || !view) return;
    const head = [
      "Job",
      "Worker",
      "Role",
      ...data.days.flatMap(day => [
        `${dow(day)} ${monthDay(day)} Reg`,
        `${dow(day)} ${monthDay(day)} OT`,
      ]),
      "Regular",
      "Overtime",
      "Total",
      "Other recorded hours",
    ];
    const lines = view.jobIds.flatMap(projectId =>
      rows
        .filter(r => r.projectId === projectId)
        .map(r => {
          const job = view.job.get(projectId);
          const person = view.worker.get(r.userId);
          const other = total(
            data.days.map(
              (_, di) =>
                view.other.get(`${r.userId}:${projectId}:${di}`)?.hours ?? 0
            )
          );
          return [
            `${job?.code ?? ""} ${job?.name ?? ""}`.trim(),
            person?.name ?? `Person ${r.userId}`,
            person?.role ?? "",
            ...data.days.flatMap((_, di) => [r.st[di] || "", r.ot[di] || ""]),
            total(r.st),
            total(r.ot),
            round2(total(r.st) + total(r.ot)),
            other || "",
          ];
        })
    );
    downloadCsv(`crew-hours-week-of-${start}.csv`, [head, ...lines]);
  }

  if (query.isLoading || !ref) return <Loading />;
  if (query.error) return <ErrorState error={query.error} />;
  if (!data || !view) return null;
  // The picked week's rows are not on screen yet (a fresh copy is on its way).
  if (!adopted) return <Loading />;

  const allSt = total(rows.flatMap(r => r.st));
  const allOt = total(rows.flatMap(r => r.ot));
  const otherHours = total(Array.from(view.other.values()).map(c => c.hours));
  const cost = data.entries.every(e => e.cost === null)
    ? null
    : total(data.entries.map(e => e.cost ?? 0));
  const people = new Set(
    rows.filter(r => total(r.st) + total(r.ot) > 0).map(r => r.userId)
  ).size;
  const problem = invalid.size
    ? "Not saved yet: fix the boxes outlined in red. Hours go in quarter hours, up to 24."
    : view.over.size
      ? "Not saved yet: a worker has more than 24 hours in one day (outlined in red)."
      : null;
  const addJob = data.projects.filter(
    p => p.open && !view.jobIds.includes(p.id)
  );
  let rowIndex = 0;

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <WeekPicker
          value={start}
          today={today}
          onChange={value => void changeWeek(value)}
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => copyLastWeek(false)}
          >
            <Copy className="size-4" />
            Copy last week's crew
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => copyLastWeek(true)}
          >
            <Copy className="size-4" />
            Copy crew and hours
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!rows.length}
            onClick={exportCsv}
          >
            <Download className="size-4" />
            Export week (CSV)
          </Button>
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        data-save-state={
          problem
            ? "blocked"
            : status.kind === "error"
              ? "error"
              : dirty || status.kind === "saving"
                ? "saving"
                : "saved"
        }
        className={`flex flex-wrap items-center gap-3 rounded border px-3 py-2 text-sm ${
          problem || status.kind === "error"
            ? "border-[var(--ks-red)] bg-[var(--ks-red-soft)]"
            : "border-[var(--ks-rule)] bg-[var(--ks-surface)]"
        }`}
      >
        {problem ? (
          <span className="font-medium text-[var(--ks-red)]">{problem}</span>
        ) : status.kind === "error" ? (
          <>
            <span className="min-w-0 flex-1 font-medium text-[var(--ks-red)]">
              Not saved. {status.message}
            </span>
            {status.conflict ? (
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                Load their changes
              </Button>
            ) : (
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
            )}
          </>
        ) : dirty || status.kind === "saving" ? (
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
              Hours and crew save by themselves as you type
              {status.kind === "saved"
                ? `. Last saved ${status.at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
                : "."}
            </span>
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Kpi
          label="Workers with hours"
          value={people}
          sub={`${view.jobIds.length} job${view.jobIds.length === 1 ? "" : "s"} this week`}
        />
        <Kpi label="Regular hours" value={allSt} />
        <Kpi
          label="Overtime hours"
          value={allOt}
          tone={allOt ? "amber" : undefined}
        />
        <Kpi
          label="Total entered here"
          value={round2(allSt + allOt)}
          sub={
            [
              otherHours ? `+ ${otherHours} h from reports and timesheets` : "",
              cost !== null ? `${fmtMoney(cost)} labor cost saved` : "",
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
      </div>

      {data.timeLockedThrough && view.locked.some(Boolean) && (
        <div className="flex items-center gap-2 rounded border border-[var(--ks-rule)] bg-[var(--ks-gray-soft)] px-3 py-2 text-sm">
          <LockKeyhole className="size-4 shrink-0" />
          Time is locked through {fmtDate(data.timeLockedThrough)}. Days up to
          then are shown but cannot be changed.
        </div>
      )}
      {!data.codes.overtimeId && (
        <div className="rounded border border-[var(--ks-amber)] bg-[var(--ks-amber-soft)] px-3 py-2 text-sm">
          Overtime is switched off: there is no active time code named
          "Overtime". Add one in Admin, Time &amp; expense codes.
        </div>
      )}

      {!view.jobIds.length && (
        <div className="ks-panel px-6 py-10 text-center">
          <div className="text-[15px] font-semibold">
            No hours for the week of {fmtDate(start)} yet.
          </div>
          <p className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">
            Add a job, then add the workers who were on it and type their
            regular and overtime hours for each day. Everything saves by itself
            as you go. Or copy last week's crew to start from the same people.
          </p>
        </div>
      )}

      {view.jobIds.map(projectId => {
        const job = view.job.get(projectId);
        const jobRows = rows
          .filter(r => r.projectId === projectId)
          .sort((a, b) =>
            (view.worker.get(a.userId)?.name ?? "").localeCompare(
              view.worker.get(b.userId)?.name ?? ""
            )
          );
        const onJob = new Set(jobRows.map(r => r.userId));
        const st = total(jobRows.flatMap(r => r.st));
        const ot = total(jobRows.flatMap(r => r.ot));
        return (
          <Panel
            key={projectId}
            title={
              <span>
                {job?.code ? `${job.code} · ` : ""}
                {job?.name ?? `Job ${projectId}`}
                {!job?.open && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    not active: hours can be corrected, not added
                  </span>
                )}
              </span>
            }
            actions={
              <span className="num text-xs text-muted-foreground">
                {jobRows.length} worker{jobRows.length === 1 ? "" : "s"} · {st}{" "}
                reg · {ot} OT
              </span>
            }
          >
            <div className="overflow-x-auto">
              <table className="ks-table min-w-[1080px]">
                <thead>
                  <tr>
                    <th className="w-[220px]">Worker</th>
                    {data.days.map((day, di) => (
                      <th
                        key={day}
                        className={`text-center ${view.locked[di] ? "bg-[var(--ks-gray-soft)]" : ""}`}
                      >
                        <div
                          className={
                            day === today
                              ? "font-semibold text-[var(--ks-ink)]"
                              : ""
                          }
                        >
                          {dow(day)} {monthDay(day)}
                        </div>
                        <div className="mt-0.5 flex justify-center gap-1 text-xs font-normal">
                          <span className="w-11 text-center">Reg</span>
                          <span className="w-11 text-center">OT</span>
                        </div>
                      </th>
                    ))}
                    <th className="text-right">Reg</th>
                    <th className="text-right">OT</th>
                    <th className="text-right">Total</th>
                    <th className="w-9" />
                  </tr>
                </thead>
                <tbody>
                  {jobRows.map(row => {
                    const person = view.worker.get(row.userId);
                    const index = rowIndex++;
                    const hasHeld = data.days.some(
                      (_, di) =>
                        view.held.has(`${row.userId}:${projectId}:${di}:st`) ||
                        view.held.has(`${row.userId}:${projectId}:${di}:ot`)
                    );
                    const hasOther = data.days.some((_, di) =>
                      view.other.has(`${row.userId}:${projectId}:${di}`)
                    );
                    return (
                      <tr key={`${generation}:${row.key}`}>
                        <td>
                          <div className="font-medium">
                            {person?.name ?? `Person ${row.userId}`}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {person?.role ?? "No job role"}
                            {person && !person.active
                              ? " · no longer active"
                              : ""}
                          </div>
                        </td>
                        {data.days.map((day, di) => {
                          const other = view.other.get(
                            `${row.userId}:${projectId}:${di}`
                          );
                          const over = view.over.has(`${row.userId}:${di}`);
                          const cantAdd =
                            view.locked[di] || !job?.open || !person?.active;
                          return (
                            <td
                              key={day}
                              className={`text-center align-top ${view.locked[di] ? "bg-[var(--ks-gray-soft)]" : ""}`}
                            >
                              <div className="flex justify-center gap-1">
                                {(["st", "ot"] as const).map(kind => {
                                  const cell = `${row.key}:${di}:${kind}`;
                                  const held = view.held.has(
                                    `${row.userId}:${projectId}:${di}:${kind}`
                                  );
                                  return (
                                    <HoursBox
                                      key={kind}
                                      value={row[kind][di]}
                                      position={`${index}:${di}:${kind}`}
                                      label={`${person?.name ?? "Worker"}, ${dow(day)} ${monthDay(day)}, ${kind === "st" ? "regular" : "overtime"} hours`}
                                      over={over}
                                      disabled={
                                        held ||
                                        (cantAdd && !row[kind][di]) ||
                                        view.locked[di] ||
                                        (kind === "ot" &&
                                          !data.codes.overtimeId)
                                      }
                                      onChange={value =>
                                        setCell(row.key, kind, di, value)
                                      }
                                      onInvalid={bad => flag(cell, bad)}
                                    />
                                  );
                                })}
                              </div>
                              {other && (
                                <div
                                  className="num mt-0.5 text-xs text-[var(--ks-blue)]"
                                  title={`Already recorded from: ${Array.from(other.sources).join(", ")}. Not editable here.`}
                                >
                                  + {other.hours} h{" "}
                                  {Array.from(other.sources)[0]}
                                </div>
                              )}
                              {over && (
                                <div className="num mt-0.5 text-xs font-medium text-[var(--ks-red)]">
                                  {view.dayTotal.get(`${row.userId}:${di}`)} h
                                  in the day
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="num text-right">
                          {total(row.st) || ""}
                        </td>
                        <td className="num text-right">
                          {total(row.ot) || ""}
                        </td>
                        <td className="num text-right font-semibold">
                          {round2(total(row.st) + total(row.ot)) || ""}
                        </td>
                        <td>
                          {!hasHeld && !hasOther && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7"
                              aria-label={`Remove ${person?.name ?? "worker"} from ${job?.name ?? "this job"} this week`}
                              title="Take this worker off this job for the week"
                              onClick={async () => {
                                const hours = round2(
                                  total(row.st) + total(row.ot)
                                );
                                if (
                                  hours > 0 &&
                                  !(await confirmAction({
                                    title: `Remove ${person?.name ?? "this worker"} from ${job?.name ?? "this job"}?`,
                                    body: `Their ${hours} hours on this job this week are removed. The removal is recorded in the history.`,
                                    confirmLabel: "Remove hours",
                                  }))
                                )
                                  return;
                                setRows(current =>
                                  current.filter(r => r.key !== row.key)
                                );
                                setInvalid(
                                  current =>
                                    new Set(
                                      Array.from(current).filter(
                                        cell => !cell.startsWith(`${row.key}:`)
                                      )
                                    )
                                );
                              }}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!jobRows.length && (
                    <tr>
                      <td
                        colSpan={12}
                        className="text-sm text-muted-foreground"
                      >
                        No workers on this job yet for the week. Add one to keep
                        the job on this week.
                      </td>
                    </tr>
                  )}
                </tbody>
                {jobRows.length > 1 && (
                  <tfoot>
                    <tr className="bg-[var(--ks-surface)] text-[13px] font-semibold">
                      <td className="px-3 py-2">Job total</td>
                      {data.days.map((day, di) => (
                        <td key={day} className="num px-3 py-2 text-center">
                          {round2(
                            jobRows.reduce((n, r) => n + r.st[di] + r.ot[di], 0)
                          ) || ""}
                        </td>
                      ))}
                      <td className="num px-3 py-2 text-right">{st || ""}</td>
                      <td className="num px-3 py-2 text-right">{ot || ""}</td>
                      <td className="num px-3 py-2 text-right">
                        {round2(st + ot) || ""}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {job?.open && (
              <div className="border-t border-[var(--ks-rule-soft)] px-3 py-2">
                <PickerButton
                  label="Add worker"
                  placeholder="Search the register…"
                  empty="No one else in the register matches."
                  options={data.workers
                    .filter(w => w.active && !onJob.has(w.id))
                    .map(w => ({ value: w.id, label: w.name, hint: w.role }))}
                  onPick={userId =>
                    setRows(current => [
                      ...current,
                      {
                        key: keyOf(userId, projectId),
                        userId,
                        projectId,
                        st: zeros(),
                        ot: zeros(),
                      },
                    ])
                  }
                />
              </div>
            )}
          </Panel>
        );
      })}

      <PickerButton
        label="Add a job to this week"
        placeholder="Search jobs…"
        empty="Every active job you manage is already listed."
        disabled={!addJob.length}
        options={addJob.map(p => ({
          value: p.id,
          label: `${p.code ? `${p.code} · ` : ""}${p.name}`,
        }))}
        onPick={projectId => setExtraJobs(current => [...current, projectId])}
      />
    </div>
  );
}
