import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Panel, Field } from "@/components/ks/Layout";
import {
  enrollVault,
  unlockVault,
  lockOfflineVault,
  getOfflineVault,
  getRecord,
  putRecord,
  listRecords,
  saveDraft,
  photoFromFile,
  type Vault,
  type JobSnapshot,
  type OfflineDraft,
  type CaptureQueue,
} from "./store";
import { syncDraft, syncCapture, type FieldApi } from "./sync";

import { offlineWorkDate } from "./dates";
import { ConflictReview } from "./ConflictReview";
const selectClass = "h-9 rounded border bg-background px-2 text-sm w-full";
export default function FieldOffline() {
  const client = trpc.useUtils().client;
  const [vault, setVault] = useState<Vault | null>(getOfflineVault());
  const [account, setAccount] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [onlineUser, setOnlineUser] = useState<number | null>(null);
  const [serverJobs, setServerJobs] = useState<{ id: number; name: string }[]>(
    []
  );
  const [jobs, setJobs] = useState<JobSnapshot[]>([]);
  const [jobId, setJobId] = useState(0);
  const [drafts, setDrafts] = useState<OfflineDraft[]>([]);
  const [captures, setCaptures] = useState<CaptureQueue[]>([]);
  const [current, setCurrent] = useState<OfflineDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [shell, setShell] = useState("Offline shell not yet prepared");
  const job = jobs.find(j => j.id === (current?.payload.projectId ?? jobId));
  const mutable = current?.status === "saved" || current?.status === "synced";
  const api: FieldApi = {
    me: () => client.auth.me.query(),
    save: input => client.daily.save.mutate(input),
    photo: input => client.daily.uploadPhoto.mutate(input),
    get: id => client.daily.get.query({ id }),
    capture: input => client.production.capture.mutate(input),
  };
  const load = async (v: Vault) => {
    const [j, d, c] = await Promise.all([
      listRecords<JobSnapshot>(v, "job:"),
      listRecords<OfflineDraft>(v, "draft:"),
      listRecords<CaptureQueue>(v, "capture:"),
    ]);
    if (getOfflineVault() !== v) return;
    setJobs(j);
    setDrafts(d);
    setCaptures(c);
    if (!jobId && j.length) setJobId(j[0].id);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const lock = () => {
    lockOfflineVault();
    setVault(null);
    setJobs([]);
    setServerJobs([]);
    setJobId(0);
    setDrafts([]);
    setCaptures([]);
    setCurrent(null);
    setDirty(false);
    setPassphrase("");
    setNotice("Vault locked. Encrypted unsynced work remains on this device.");
  };
  const verify = async () => {
    const user = await client.auth.me.query();
    setOnlineUser(user?.id ?? null);
    if (user && !account) setAccount(String(user.id));
    if (vault && user?.id !== vault.userId) {
      lock();
      throw new Error(
        "Account session changed. Local vault locked; unsynced work is retained."
      );
    }
    if (!user)
      throw new Error(
        "Sign in online before caching or synchronizing. Local work is retained."
      );
    return user;
  };
  useEffect(() => {
    if (navigator.serviceWorker?.controller)
      setShell("Offline shell ready for reload");
    void client.auth.me
      .query()
      .then(user => {
        setOnlineUser(user?.id ?? null);
        if (user) setAccount(String(user.id));
      })
      .catch(() => {});
    if (vault) void load(vault);
    const onLock = () => {
      setVault(null);
      setJobs([]);
      setServerJobs([]);
      setJobId(0);
      setDrafts([]);
      setCaptures([]);
      setCurrent(null);
      setDirty(false);
    };
    window.addEventListener("offline-vault-locked", onLock);
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("keystone-auth")
        : null;
    if (channel) channel.onmessage = () => lock();
    return () => {
      window.removeEventListener("offline-vault-locked", onLock);
      channel?.close();
    };
  }, []);
  useEffect(() => {
    if (!vault) return;
    const check = () => {
      if (navigator.onLine)
        void client.auth.me
          .query()
          .then(user => {
            if (user?.id !== vault.userId) lock();
          })
          .catch(() => {});
    };
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [vault]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "Unsaved offline edits";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const prepareShell = async () => {
    if (!("serviceWorker" in navigator))
      throw new Error("This browser does not support an offline shell.");
    await navigator.serviceWorker.register("/field-sw.js", { scope: "/" });
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active)
      throw new Error("Offline shell installation is not complete.");
    setShell("Offline shell ready for reload");
    await navigator.storage?.persist?.();
  };
  const cacheJob = async () => {
    if (!vault || !jobId) throw new Error("Unlock a vault and choose a job.");
    await verify();
    const [p, refs, taskData, reports] = await Promise.all([
      client.projects.get.query({ id: jobId }),
      client.ref.all.query(),
      client.tasks.list.query({ projectId: jobId }),
      client.daily.list.query({ projectId: jobId }),
    ]);
    if (!p.privileges.includes("dailyreport.create"))
      throw new Error(
        "Daily report creation permission is required for this job."
      );
    const snapshot: JobSnapshot = {
      id: jobId,
      name: p.project.name,
      cachedAt: new Date().toISOString(),
      timeZone: refs.org.timezone || "America/Phoenix",
      users: refs.users.map(u => ({ id: u.id, name: u.name })),
      tasks: taskData.tasks
        .filter(t => !t.isSummary)
        .map(t => ({ id: t.id, name: t.name })),
      equipment: refs.equipment.map(e => ({ id: e.id, name: e.name })),
      reports: reports
        .filter(r => ["draft", "rejected"].includes(r.status))
        .map(r => ({
          id: r.id,
          reportDate: r.reportDate,
          revision: r.revision,
        })),
    };
    await putRecord(vault, "job:" + jobId, snapshot);
    await prepareShell();
    await load(vault);
    setNotice(
      "Job cached in encrypted local storage. Offline editing is ready after the shell finishes installing."
    );
  };
  const selectDraft = (d: OfflineDraft) => {
    if (
      dirty &&
      !window.confirm(
        "Discard unsaved edits in the form? Your last saved offline copy is retained."
      )
    )
      return;
    setCurrent(d);
    setDirty(false);
  };
  const newDraft = async () => {
    if (!vault || !jobs.some(j => j.id === jobId))
      throw new Error("Cache and select a job first.");
    if (dirty)
      throw new Error(
        "Save current offline edits before starting another report."
      );
    const d = await saveDraft(vault, {
      id: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      storageVersion: 0,
      status: "saved",
      photos: [],
      updatedAt: "",
      payload: {
        projectId: jobId,
        reportDate: offlineWorkDate(jobs.find(j => j.id === jobId)?.timeZone),
        foremanId: vault.userId,
        weather: "",
        temperature: "",
        workPerformed: "",
        safetyNotes: "",
        delayNotes: "",
        crew: [],
        equipment: [],
        progress: [],
      },
    });
    setCurrent(d);
    setDirty(false);
    await load(vault);
  };
  const cacheReport = async (id: number) => {
    if (!vault) return;
    await verify();
    if (dirty) throw new Error("Save current offline edits first.");
    const existing = drafts.find(
      d => d.reportId === id && d.status !== "synced"
    );
    if (existing) {
      selectDraft(existing);
      return;
    }
    const r = await client.daily.get.query({ id });
    if (!r.canEdit) throw new Error("This report is no longer editable.");
    const p = r.report;
    const d = await saveDraft(vault, {
      id: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      storageVersion: 0,
      status: "saved",
      reportId: id,
      expectedRevision: p.revision,
      photos: [],
      updatedAt: "",
      payload: {
        projectId: p.projectId,
        reportDate: p.reportDate,
        foremanId: p.foremanId,
        weather: p.weather ?? "",
        temperature: p.temperature ?? "",
        workPerformed: p.workPerformed ?? "",
        safetyNotes: p.safetyNotes ?? "",
        delayNotes: p.delayNotes ?? "",
        crew: r.crew.map(c => ({
          userId: c.userId ?? 0,
          jobRoleId: c.jobRoleId,
          taskId: c.taskId,
          stHours: c.stHours,
          otHours: c.otHours,
        })),
        equipment: r.equipment.map(e => ({
          equipmentId: e.equipmentId,
          operatingHours: e.operatingHours,
          standbyHours: e.standbyHours,
        })),
        progress: r.progress
          .filter(p => !p.productionEventId)
          .map(p => ({
            taskId: p.taskId,
            tons: p.tons,
            pieces: p.pieces,
            note: p.note,
          })),
      },
    });
    setCurrent(d);
    setDirty(false);
    await load(vault);
    setNotice(
      "Editable report cached. Linked model production stays on the server and is preserved separately."
    );
  };
  const update = (patch: Partial<OfflineDraft["payload"]>) => {
    if (current && mutable) {
      setCurrent({ ...current, payload: { ...current.payload, ...patch } });
      setDirty(true);
    }
  };
  const persist = async (queue = false) => {
    if (!vault || !current || !mutable) return;
    const d = await saveDraft(vault, {
      ...current,
      status: queue ? "pending" : "saved",
      operationId:
        current.status === "synced" ? crypto.randomUUID() : current.operationId,
      savedReceipt:
        current.status === "synced" ? undefined : current.savedReceipt,
      error: undefined,
      errorCode: undefined,
    });
    setCurrent(d);
    setDirty(false);
    await load(vault);
    setNotice(
      queue
        ? "Queued durably. Use Sync now while connected; queued data is frozen until acknowledged."
        : "Offline draft saved on this device."
    );
  };
  const sync = async () => {
    if (!vault) return;
    if (dirty)
      throw new Error("Save or queue current edits before synchronizing.");
    await verify();
    const execute = async () => {
      for (const d of await listRecords<OfflineDraft>(vault, "draft:")) {
        const result = await syncDraft(vault, d.id, api);
        if (result && current?.id === result.id) setCurrent(result);
        if (result?.errorCode === "UNAUTHORIZED") break;
      }
      for (const c of await listRecords<CaptureQueue>(vault, "capture:"))
        await syncCapture(vault, c.id, api);
    };
    if (navigator.locks)
      await navigator.locks.request(
        `keystone-field-sync-${vault.userId}`,
        execute
      );
    else await execute();
    await load(vault);
    setNotice(
      "Sync pass finished. Review each status; failed or conflicting work remains local."
    );
  };
  const resolveConflict = async () => {
    if (
      !vault ||
      !current ||
      current.status !== "conflict" ||
      !current.reportId ||
      current.savedReceipt
    )
      throw new Error(
        "This conflict needs manual review in the online report. Export local recovery before changing anything."
      );
    await verify();
    const latest = await client.daily.get.query({ id: current.reportId });
    if (!latest.canEdit)
      throw new Error("Server report is not editable. Local work is retained.");
    if (
      !window.confirm(
        "Create a new edit using your local fields over the current server report? Review the local/server comparison first. This does not submit or approve."
      )
    )
      return;
    await putRecord(
      vault,
      "conflict-history:" + current.id + ":" + current.operationId,
      current
    );
    const next = await saveDraft(vault, {
      ...current,
      status: "saved",
      operationId: crypto.randomUUID(),
      expectedRevision: latest.report.revision,
      savedReceipt: undefined,
      serverSnapshot: latest,
      error: undefined,
      errorCode: undefined,
    });
    setCurrent(next);
    setDirty(false);
    await load(vault);
    setNotice(
      "New edit based on current server revision. Review and Queue for sync when ready."
    );
  };
  const reviseRejected = async () => {
    if (
      !vault ||
      !current ||
      current.status !== "failed" ||
      current.errorCode !== "BAD_REQUEST" ||
      current.savedReceipt
    )
      return;
    const next = await saveDraft(vault, {
      ...current,
      status: "saved",
      operationId: crypto.randomUUID(),
      error: undefined,
      errorCode: undefined,
    });
    setCurrent(next);
    setDirty(false);
    await load(vault);
    setNotice(
      "Rejected input is editable again. Correct it, then queue a new operation."
    );
  };
  const download = () => {
    if (!current) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(current, null, 2)], { type: "application/json" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `field-recovery-${current.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <main className="space-y-4 p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Field offline</h1>
          <p>
            Encrypted drafts, crew, production and photos. Foreground sync only;
            approval stays online.
          </p>
        </div>
        <a className="underline" href="/">
          Online workspace / sign in
        </a>
      </header>
      <p role="status" className="rounded border p-3">
        {notice || "Prepare this device online before going to the field."}
      </p>
      {!vault ? (
        <Panel title="Unlock local field work" bodyClassName="p-4 space-y-3">
          <p>
            Use a private device and a unique local passphrase. Forgetting it
            makes encrypted local data unrecoverable. No job data is shown until
            unlocked.
          </p>
          <Field label="Account ID">
            <Input
              aria-label="Account ID"
              value={account}
              onChange={e => setAccount(e.target.value)}
              inputMode="numeric"
            />
          </Field>
          <Field label="Local passphrase">
            <Input
              aria-label="Local passphrase"
              type="password"
              value={passphrase}
              onChange={e => setPassphrase(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (navigator.onLine) {
                    const user = await client.auth.me.query().catch(() => null);
                    if (user && user.id !== Number(account))
                      throw new Error(
                        "Sign out of the other account before unlocking this account's offline data."
                      );
                  }
                  const v = await unlockVault(Number(account), passphrase);
                  setVault(v);
                  setPassphrase("");
                  await load(v);
                  setNotice(
                    "Vault unlocked locally. Server login is required before sync."
                  );
                })
              }
            >
              Unlock offline vault
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const user = await verify();
                  if (Number(account) !== user.id)
                    throw new Error(
                      "Account ID must match the signed-in account."
                    );
                  const v = await enrollVault(user.id, passphrase);
                  setVault(v);
                  setPassphrase("");
                  await load(v);
                  await prepareShell();
                  setNotice(
                    "Vault created. Load available jobs and cache the selected job."
                  );
                })
              }
            >
              Create offline vault
            </Button>
          </div>
          <p className="text-xs">
            {onlineUser
              ? `Signed-in account ID: ${onlineUser}`
              : "No verified online account session. Offline unlock is available for an enrolled account."}
          </p>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span>Unlocked account {vault.userId}</span>
            <Button variant="outline" disabled={busy} onClick={lock}>
              Lock vault
            </Button>
            <Button disabled={busy} onClick={() => void run(sync)}>
              Sync now
            </Button>
            <span className="text-xs">{shell}</span>
          </div>
          <Panel title="Selected job cache" bodyClassName="p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await verify();
                    const p = await client.projects.list.query();
                    setServerJobs(p.map(j => ({ id: j.id, name: j.name })));
                    setNotice("Choose one job to cache for offline work.");
                  })
                }
              >
                Load available jobs
              </Button>
              <select
                aria-label="Selected job"
                className={selectClass}
                value={jobId || ""}
                onChange={e => {
                  setJobId(Number(e.target.value));
                  if (!dirty) setCurrent(null);
                }}
              >
                <option value="">Choose a job</option>
                {[
                  ...new Map(
                    [...jobs, ...serverJobs].map(j => [j.id, j])
                  ).values(),
                ].map(j => (
                  <option key={j.id} value={j.id}>
                    {j.name} · #{j.id}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                disabled={busy || !jobId}
                onClick={() => void run(cacheJob)}
              >
                Cache job
              </Button>
              <Button
                disabled={busy || !jobs.some(j => j.id === jobId)}
                onClick={() => void run(newDraft)}
              >
                New offline report
              </Button>
            </div>
            {jobs.find(j => j.id === jobId) && (
              <p className="text-xs">
                Cached {jobs.find(j => j.id === jobId)!.cachedAt}. Cached
                permission/reference data may be stale; the server rechecks
                every operation.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {jobs
                .find(j => j.id === jobId)
                ?.reports.map(r => (
                  <Button
                    key={r.id}
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(() => cacheReport(r.id))}
                  >
                    Cache report #{r.id} · {r.reportDate}
                  </Button>
                ))}
            </div>
          </Panel>
          <Panel title="Durable queue" bodyClassName="p-3 space-y-2">
            <p className="text-xs">
              Saved drafts wait for Queue for sync. Pending, syncing and failed
              operations cannot be edited; retry uses the same operation ID.
              Browser restart preserves saved work and photos.
            </p>
            {drafts.map(d => (
              <button
                className="block w-full rounded border p-3 text-left"
                key={d.id}
                disabled={busy}
                onClick={() => selectDraft(d)}
              >
                <strong>
                  {d.payload.reportDate} ·{" "}
                  {jobs.find(j => j.id === d.payload.projectId)?.name ??
                    d.payload.projectId}
                </strong>{" "}
                — <span>{d.status}</span> · {d.photos.length} photos{" "}
                {d.reportId ? `· report #${d.reportId}` : "· new report"}
                {d.error && (
                  <span className="block text-red-700">{d.error}</span>
                )}
              </button>
            ))}
            {captures.map(c => (
              <div key={c.id} className="rounded border p-3">
                Model capture · report #{c.payload.reportId} ·{" "}
                {c.payload.pieces.length} pieces · {c.status}
                {c.error && <p>{c.error}</p>}
                {c.status === "conflict" && (
                  <p>
                    Retained for review. Return to the model and review current
                    report revision/identity before making a new capture.
                  </p>
                )}
              </div>
            ))}
            {!drafts.length && !captures.length && <p>No offline work yet.</p>}
          </Panel>
          {current && (
            <Panel
              title={`Offline report · ${current.status}${dirty ? " · unsaved changes" : ""}`}
              bodyClassName="p-4 space-y-4"
            >
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy || !mutable}
                  onClick={() => void run(() => persist(false))}
                >
                  Save offline draft
                </Button>
                <Button
                  disabled={busy || !mutable}
                  onClick={() => void run(() => persist(true))}
                >
                  Queue for sync
                </Button>
                <Button variant="outline" onClick={download}>
                  Export local recovery
                </Button>
                {current.status === "conflict" && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(resolveConflict)}
                  >
                    Resolve using local fields
                  </Button>
                )}
                {current.status === "failed" &&
                  current.errorCode === "BAD_REQUEST" &&
                  !current.savedReceipt && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void run(reviseRejected)}
                    >
                      Revise rejected input
                    </Button>
                  )}
              </div>
              {current.status === "conflict" && (
                <ConflictReview
                  local={current.payload}
                  snapshot={current.serverSnapshot}
                  job={job}
                />
              )}
              <fieldset disabled={busy || !mutable} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Report date">
                    <Input
                      aria-label="Report date"
                      type="date"
                      value={current.payload.reportDate}
                      onChange={e => update({ reportDate: e.target.value })}
                    />
                  </Field>
                  <Field label="Weather">
                    <Input
                      aria-label="Weather"
                      value={current.payload.weather}
                      onChange={e => update({ weather: e.target.value })}
                    />
                  </Field>
                  <Field label="Temperature">
                    <Input
                      aria-label="Temperature"
                      value={current.payload.temperature}
                      onChange={e => update({ temperature: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="Foreman">
                  <select
                    aria-label="Foreman"
                    className={selectClass}
                    value={current.payload.foremanId ?? ""}
                    onChange={e =>
                      update({ foremanId: Number(e.target.value) || null })
                    }
                  >
                    <option value="">Unassigned</option>
                    {job?.users.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.name ?? u.id}
                      </option>
                    ))}
                  </select>
                </Field>
                {(["workPerformed", "safetyNotes", "delayNotes"] as const).map(
                  (key, i) => (
                    <Field
                      key={key}
                      label={
                        ["Work performed", "Safety notes", "Delay notes"][i]
                      }
                    >
                      <Textarea
                        aria-label={
                          ["Work performed", "Safety notes", "Delay notes"][i]
                        }
                        value={current.payload[key]}
                        onChange={e => update({ [key]: e.target.value })}
                      />
                    </Field>
                  )
                )}
                <h2 className="font-semibold">Crew hours</h2>
                {current.payload.crew.map((c, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-5">
                    <select
                      aria-label={`Crew ${i + 1} person`}
                      className={selectClass}
                      value={c.userId || ""}
                      onChange={e =>
                        update({
                          crew: current.payload.crew.map((r, n) =>
                            n === i
                              ? { ...r, userId: Number(e.target.value) }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">Person</option>
                      {job?.users.map(u => (
                        <option key={u.id} value={u.id}>
                          {u.name ?? u.id}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Crew ${i + 1} task`}
                      className={selectClass}
                      value={c.taskId ?? ""}
                      onChange={e =>
                        update({
                          crew: current.payload.crew.map((r, n) =>
                            n === i
                              ? { ...r, taskId: Number(e.target.value) || null }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">No task</option>
                      {job?.tasks.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {(["stHours", "otHours"] as const).map(k => (
                      <Input
                        key={k}
                        aria-label={`Crew ${i + 1} ${k}`}
                        type="number"
                        min={0}
                        max={24}
                        step="0.25"
                        value={c[k]}
                        onChange={e =>
                          update({
                            crew: current.payload.crew.map((r, n) =>
                              n === i
                                ? { ...r, [k]: Number(e.target.value) }
                                : r
                            ),
                          })
                        }
                      />
                    ))}
                    <Button
                      variant="outline"
                      onClick={() =>
                        update({
                          crew: current.payload.crew.filter((_, n) => n !== i),
                        })
                      }
                    >
                      Remove crew {i + 1}
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  onClick={() =>
                    update({
                      crew: [
                        ...current.payload.crew,
                        {
                          userId: vault.userId,
                          jobRoleId: null,
                          taskId: null,
                          stHours: 0,
                          otHours: 0,
                        },
                      ],
                    })
                  }
                >
                  Add crew
                </Button>
                <h2 className="font-semibold">Equipment hours</h2>
                {current.payload.equipment.map((c, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-4">
                    <select
                      aria-label={`Equipment ${i + 1}`}
                      className={selectClass}
                      value={c.equipmentId || ""}
                      onChange={e =>
                        update({
                          equipment: current.payload.equipment.map((r, n) =>
                            n === i
                              ? { ...r, equipmentId: Number(e.target.value) }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">Equipment</option>
                      {job?.equipment.map(u => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                    {(["operatingHours", "standbyHours"] as const).map(k => (
                      <Input
                        key={k}
                        aria-label={`Equipment ${i + 1} ${k}`}
                        type="number"
                        min={0}
                        max={24}
                        step="0.25"
                        value={c[k]}
                        onChange={e =>
                          update({
                            equipment: current.payload.equipment.map((r, n) =>
                              n === i
                                ? { ...r, [k]: Number(e.target.value) }
                                : r
                            ),
                          })
                        }
                      />
                    ))}
                    <Button
                      variant="outline"
                      onClick={() =>
                        update({
                          equipment: current.payload.equipment.filter(
                            (_, n) => n !== i
                          ),
                        })
                      }
                    >
                      Remove equipment {i + 1}
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  onClick={() =>
                    update({
                      equipment: [
                        ...current.payload.equipment,
                        { equipmentId: 0, operatingHours: 0, standbyHours: 0 },
                      ],
                    })
                  }
                >
                  Add equipment
                </Button>
                <h2 className="font-semibold">Manual production</h2>
                <p className="text-xs">
                  Linked model quantities are managed in the model and preserved
                  by the server. Do not enter them again here.
                </p>
                {current.payload.progress.map((p, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-5">
                    <select
                      aria-label={`Production ${i + 1} task`}
                      className={selectClass}
                      value={p.taskId || ""}
                      onChange={e =>
                        update({
                          progress: current.payload.progress.map((r, n) =>
                            n === i
                              ? { ...r, taskId: Number(e.target.value) }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">Sequence / task</option>
                      {job?.tasks.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {(["tons", "pieces"] as const).map(k => (
                      <Input
                        key={k}
                        aria-label={`Production ${i + 1} ${k}`}
                        type="number"
                        min={0}
                        step={k === "tons" ? "0.01" : "1"}
                        value={p[k]}
                        onChange={e =>
                          update({
                            progress: current.payload.progress.map((r, n) =>
                              n === i
                                ? { ...r, [k]: Number(e.target.value) }
                                : r
                            ),
                          })
                        }
                      />
                    ))}
                    <Input
                      aria-label={`Production ${i + 1} note`}
                      value={p.note ?? ""}
                      onChange={e =>
                        update({
                          progress: current.payload.progress.map((r, n) =>
                            n === i ? { ...r, note: e.target.value } : r
                          ),
                        })
                      }
                    />
                    <Button
                      variant="outline"
                      onClick={() =>
                        update({
                          progress: current.payload.progress.filter(
                            (_, n) => n !== i
                          ),
                        })
                      }
                    >
                      Remove production {i + 1}
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  onClick={() =>
                    update({
                      progress: [
                        ...current.payload.progress,
                        { taskId: 0, tons: 0, pieces: 0, note: null },
                      ],
                    })
                  }
                >
                  Add production
                </Button>
                <Field label="Offline photos">
                  <Input
                    aria-label="Offline photos"
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    onChange={e => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      void run(async () => {
                        const photos = await Promise.all(
                          files.map(photoFromFile)
                        );
                        setCurrent({
                          ...current,
                          photos: [...current.photos, ...photos],
                        });
                        setDirty(true);
                        setNotice(
                          "Photos added to form. Save offline draft or Queue for sync to persist them."
                        );
                      });
                    }}
                  />
                </Field>
              </fieldset>
              <div className="grid gap-3 sm:grid-cols-3">
                {current.photos.map((p, i) => (
                  <figure key={p.operationId} className="rounded border p-2">
                    <img
                      className="max-h-40"
                      alt={p.fileName}
                      src={`data:${p.mimeType};base64,${p.base64}`}
                    />
                    <figcaption>
                      {p.fileName} · {p.documentId ? "uploaded" : "local photo"}
                    </figcaption>
                    {mutable && !p.documentId && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setCurrent({
                            ...current,
                            photos: current.photos.filter((_, n) => n !== i),
                          });
                          setDirty(true);
                        }}
                      >
                        Remove photo
                      </Button>
                    )}
                  </figure>
                ))}
              </div>
            </Panel>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Save explicitly before closing. Browser storage quotas and eviction can
        remove data; export important unsynced recovery. Photos are encrypted
        locally and uploaded whole-file on retry (8 MiB limit), not in resumable
        chunks. This workspace saves draft reports; submit and approval remain
        online. Billing is disabled for the pilot.
      </p>
    </main>
  );
}
