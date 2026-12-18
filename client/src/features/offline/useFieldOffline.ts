import { confirmAction } from "@/components/ks/confirmAction";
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

const LAST_ACCOUNT = "sbp.offline.lastAccount";

export function useFieldOffline({
  client,
}: {
  client: ReturnType<typeof trpc.useUtils>["client"];
}) {
  const [vault, setVault] = useState<Vault | null>(getOfflineVault());
  useEffect(() => {
    if (vault) localStorage.setItem(LAST_ACCOUNT, String(vault.userId));
  }, [vault]);
  // The last account unlocked on this phone, so a foreman with no signal does not have to know their ID.
  const [account, setAccount] = useState(
    () => localStorage.getItem(LAST_ACCOUNT) ?? ""
  );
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
  const [shell, setShell] = useState("Not set up for offline yet");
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
    setNotice("Locked. Unsent work is still saved on this device.");
  };
  const verify = async () => {
    const user = await client.auth.me.query();
    setOnlineUser(user?.id ?? null);
    if (user && !account) setAccount(String(user.id));
    if (vault && user?.id !== vault.userId) {
      lock();
      throw new Error(
        "You are signed in as someone else. This device is locked; unsent work is still saved."
      );
    }
    if (!user)
      throw new Error(
        "Sign in with a connection first. Work saved on this device is kept."
      );
    return user;
  };
  useEffect(() => {
    if (navigator.serviceWorker?.controller)
      setShell("Ready to open with no signal");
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
      throw new Error("This browser cannot open the app with no signal.");
    await navigator.serviceWorker.register("/field-sw.js", { scope: "/" });
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active)
      throw new Error("Offline setup has not finished. Try again in a moment.");
    // Ask the worker to keep the app's files on this device, and wait until it has them.
    const saved = await new Promise<boolean>(resolve => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(false), 120_000);
      channel.port1.onmessage = event => {
        clearTimeout(timer);
        resolve(!!event.data?.ok);
      };
      reg.active!.postMessage({ type: "prepare-offline" }, [channel.port2]);
    });
    if (!saved)
      throw new Error(
        "Could not save the app for offline use. Check your connection and try again."
      );
    setShell("Ready to open with no signal");
    await navigator.storage?.persist?.();
  };
  const cacheJob = async () => {
    if (!vault || !jobId) throw new Error("Unlock first, then choose a job.");
    await verify();
    const [p, refs, taskData, reports] = await Promise.all([
      client.projects.get.query({ id: jobId }),
      client.ref.all.query(),
      client.tasks.list.query({ projectId: jobId }),
      client.daily.list.query({ projectId: jobId }),
    ]);
    if (!p.privileges.includes("dailyreport.create"))
      throw new Error(
        "You do not have permission to create daily reports on this job."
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
      "Job saved on this device. You can work with no signal once offline setup finishes."
    );
  };
  const selectDraft = async (d: OfflineDraft) => {
    if (
      dirty &&
      !(await confirmAction({
        title: "Discard unsaved changes to this report?",
        body: "The changes since the last save are lost. The last saved draft is kept.",
        confirmLabel: "Discard changes",
      }))
    )
      return;
    setCurrent(d);
    setDirty(false);
  };
  const newDraft = async () => {
    if (!vault || !jobs.some(j => j.id === jobId))
      throw new Error("Save a job to this device and select it first.");
    if (dirty) throw new Error("Save this report before starting another.");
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
    if (dirty) throw new Error("Save this report first.");
    const existing = drafts.find(
      d => d.reportId === id && d.status !== "synced"
    );
    if (existing) {
      selectDraft(existing);
      return;
    }
    const r = await client.daily.get.query({ id });
    if (!r.canEdit) throw new Error("This report can no longer be edited.");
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
      "Report saved on this device. Quantities recorded from the model are kept separately and are not changed here."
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
        ? "Ready to send. Tap Send now when you have a connection. It cannot be edited until it has been sent."
        : "Draft saved on this device."
    );
  };
  const sync = async () => {
    if (!vault) return;
    if (dirty) throw new Error("Save this report before sending.");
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
      "Sending finished. Check each report below: anything that failed or needs review is still on this device."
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
        "This report was changed online in a way that needs a person to compare. Download a copy before changing anything, then fix it in the app."
      );
    await verify();
    const latest = await client.daily.get.query({ id: current.reportId });
    if (!latest.canEdit)
      throw new Error(
        "The report in the app can no longer be edited. Your version is still on this device."
      );
    if (
      !(await confirmAction({
        title: "Replace the report in the app with this version?",
        body: "Check the side-by-side comparison first. The version in the app is overwritten. This does not submit or approve it.",
        confirmLabel: "Replace report",
      }))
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
      "Your version now starts from the latest report in the app. Review it, then tap Ready to send."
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
      "You can edit this report again. Fix it, then tap Ready to send."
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
