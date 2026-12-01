import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import {
  lockOfflineVault,
  getOfflineVault,
  putRecord,
  listRecords,
  saveDraft,
  type Vault,
  type JobSnapshot,
  type OfflineDraft,
  type CaptureQueue,
} from "./store";
import { syncDraft, syncCapture, type FieldApi } from "./sync";
import { offlineWorkDate } from "./dates";

export function useFieldOffline({
  client,
}: {
  client: ReturnType<typeof trpc.useUtils>["client"];
}) {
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
  return {
    notice,
    vault,
    account,
    setAccount,
    passphrase,
    setPassphrase,
    busy,
    run,
    setVault,
    load,
    setNotice,
    verify,
    prepareShell,
    onlineUser,
    lock,
    sync,
    shell,
    setServerJobs,
    jobId,
    setJobId,
    dirty,
    setCurrent,
    jobs,
    serverJobs,
    cacheJob,
    newDraft,
    cacheReport,
    drafts,
    selectDraft,
    captures,
    current,
    mutable,
    persist,
    download,
    resolveConflict,
    reviseRejected,
    job,
    update,
    setDirty,
  };
}
