import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Panel, Field } from "@/components/ks/Layout";
import { enrollVault, unlockVault, photoFromFile } from "./store";

import { ConflictReview } from "./ConflictReview";
import { useFieldOffline } from "./useFieldOffline";
const selectClass = "h-9 rounded border bg-background px-2 text-sm w-full";
export default function FieldOffline() {
  const client = trpc.useUtils().client;
  const fo = useFieldOffline({ client });
  const { vault, current } = fo;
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
        {fo.notice || "Prepare this device online before going to the field."}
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
              value={fo.account}
              onChange={e => fo.setAccount(e.target.value)}
              inputMode="numeric"
            />
          </Field>
          <Field label="Local passphrase">
            <Input
              aria-label="Local passphrase"
              type="password"
              value={fo.passphrase}
              onChange={e => fo.setPassphrase(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={fo.busy}
              onClick={() =>
                void fo.run(async () => {
                  if (navigator.onLine) {
                    const user = await client.auth.me.query().catch(() => null);
                    if (user && user.id !== Number(fo.account))
                      throw new Error(
                        "Sign out of the other account before unlocking this account's offline data."
                      );
                  }
                  const v = await unlockVault(
                    Number(fo.account),
                    fo.passphrase
                  );
                  fo.setVault(v);
                  fo.setPassphrase("");
                  await fo.load(v);
                  fo.setNotice(
                    "Vault unlocked locally. Server login is required before sync."
                  );
                })
              }
            >
              Unlock offline vault
            </Button>
            <Button
              variant="outline"
              disabled={fo.busy}
              onClick={() =>
                void fo.run(async () => {
                  const user = await fo.verify();
                  if (Number(fo.account) !== user.id)
                    throw new Error(
                      "Account ID must match the signed-in account."
                    );
                  const v = await enrollVault(user.id, fo.passphrase);
                  fo.setVault(v);
                  fo.setPassphrase("");
                  await fo.load(v);
                  await fo.prepareShell();
                  fo.setNotice(
                    "Vault created. Load available jobs and cache the selected job."
                  );
                })
              }
            >
              Create offline vault
            </Button>
          </div>
          <p className="text-xs">
            {fo.onlineUser
              ? `Signed-in account ID: ${fo.onlineUser}`
              : "No verified online account session. Offline unlock is available for an enrolled account."}
          </p>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span>Unlocked account {vault.userId}</span>
            <Button variant="outline" disabled={fo.busy} onClick={fo.lock}>
              Lock vault
            </Button>
            <Button disabled={fo.busy} onClick={() => void fo.run(fo.sync)}>
              Sync now
            </Button>
            <span className="text-xs">{fo.shell}</span>
          </div>
          <Panel title="Selected job cache" bodyClassName="p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={fo.busy}
                onClick={() =>
                  void fo.run(async () => {
                    await fo.verify();
                    const p = await client.projects.list.query();
                    fo.setServerJobs(p.map(j => ({ id: j.id, name: j.name })));
                    fo.setNotice("Choose one job to cache for offline work.");
                  })
                }
              >
                Load available jobs
              </Button>
              <select
                aria-label="Selected job"
                className={selectClass}
                value={fo.jobId || ""}
                onChange={e => {
                  fo.setJobId(Number(e.target.value));
                  if (!fo.dirty) fo.setCurrent(null);
                }}
              >
                <option value="">Choose a job</option>
                {[
                  ...new Map(
                    [...fo.jobs, ...fo.serverJobs].map(j => [j.id, j])
                  ).values(),
                ].map(j => (
                  <option key={j.id} value={j.id}>
                    {j.name} · #{j.id}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                disabled={fo.busy || !fo.jobId}
                onClick={() => void fo.run(fo.cacheJob)}
              >
                Cache job
              </Button>
              <Button
                disabled={fo.busy || !fo.jobs.some(j => j.id === fo.jobId)}
                onClick={() => void fo.run(fo.newDraft)}
              >
                New offline report
              </Button>
            </div>
            {fo.jobs.find(j => j.id === fo.jobId) && (
              <p className="text-xs">
                Cached {fo.jobs.find(j => j.id === fo.jobId)!.cachedAt}. Cached
                permission/reference data may be stale; the server rechecks
                every operation.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {fo.jobs
                .find(j => j.id === fo.jobId)
                ?.reports.map(r => (
                  <Button
                    key={r.id}
                    size="sm"
                    variant="outline"
                    disabled={fo.busy}
                    onClick={() => void fo.run(() => fo.cacheReport(r.id))}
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
            {fo.drafts.map(d => (
              <button
                className="block w-full rounded border p-3 text-left"
                key={d.id}
                disabled={fo.busy}
                onClick={() => fo.selectDraft(d)}
              >
                <strong>
                  {d.payload.reportDate} ·{" "}
                  {fo.jobs.find(j => j.id === d.payload.projectId)?.name ??
                    d.payload.projectId}
                </strong>{" "}
                — <span>{d.status}</span> · {d.photos.length} photos{" "}
                {d.reportId ? `· report #${d.reportId}` : "· new report"}
                {d.error && (
                  <span className="block text-red-700">{d.error}</span>
                )}
              </button>
            ))}
            {fo.captures.map(c => (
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
            {!fo.drafts.length && !fo.captures.length && (
              <p>No offline work yet.</p>
            )}
          </Panel>
          {current && (
            <Panel
              title={`Offline report · ${current.status}${fo.dirty ? " · unsaved changes" : ""}`}
              bodyClassName="p-4 space-y-4"
            >
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={fo.busy || !fo.mutable}
                  onClick={() => void fo.run(() => fo.persist(false))}
                >
                  Save offline draft
                </Button>
                <Button
                  disabled={fo.busy || !fo.mutable}
                  onClick={() => void fo.run(() => fo.persist(true))}
                >
                  Queue for sync
                </Button>
                <Button variant="outline" onClick={fo.download}>
                  Export local recovery
                </Button>
                {current.status === "conflict" && (
                  <Button
                    variant="outline"
                    disabled={fo.busy}
                    onClick={() => void fo.run(fo.resolveConflict)}
                  >
                    Resolve using local fields
                  </Button>
                )}
                {current.status === "failed" &&
                  current.errorCode === "BAD_REQUEST" &&
                  !current.savedReceipt && (
                    <Button
                      variant="outline"
                      disabled={fo.busy}
                      onClick={() => void fo.run(fo.reviseRejected)}
                    >
                      Revise rejected input
                    </Button>
                  )}
              </div>
              {current.status === "conflict" && (
                <ConflictReview
                  local={current.payload}
                  snapshot={current.serverSnapshot}
                  job={fo.job}
                />
              )}
              <fieldset disabled={fo.busy || !fo.mutable} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Report date">
                    <Input
                      aria-label="Report date"
                      type="date"
                      value={current.payload.reportDate}
                      onChange={e => fo.update({ reportDate: e.target.value })}
                    />
                  </Field>
                  <Field label="Weather">
                    <Input
                      aria-label="Weather"
                      value={current.payload.weather}
                      onChange={e => fo.update({ weather: e.target.value })}
                    />
                  </Field>
                  <Field label="Temperature">
                    <Input
                      aria-label="Temperature"
                      value={current.payload.temperature}
                      onChange={e => fo.update({ temperature: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="Foreman">
                  <select
                    aria-label="Foreman"
                    className={selectClass}
                    value={current.payload.foremanId ?? ""}
                    onChange={e =>
                      fo.update({ foremanId: Number(e.target.value) || null })
                    }
                  >
                    <option value="">Unassigned</option>
                    {fo.job?.users.map(u => (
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
                        onChange={e => fo.update({ [key]: e.target.value })}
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
                        fo.update({
                          crew: current.payload.crew.map((r, n) =>
                            n === i
                              ? { ...r, userId: Number(e.target.value) }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">Person</option>
                      {fo.job?.users.map(u => (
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
                        fo.update({
                          crew: current.payload.crew.map((r, n) =>
                            n === i
                              ? { ...r, taskId: Number(e.target.value) || null }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">No task</option>
                      {fo.job?.tasks.map(t => (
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
                          fo.update({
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
                        fo.update({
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
                    fo.update({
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
                        fo.update({
                          equipment: current.payload.equipment.map((r, n) =>
                            n === i
                              ? { ...r, equipmentId: Number(e.target.value) }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">Equipment</option>
                      {fo.job?.equipment.map(u => (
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
                          fo.update({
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
                        fo.update({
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
                    fo.update({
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
                        fo.update({
                          progress: current.payload.progress.map((r, n) =>
                            n === i
                              ? { ...r, taskId: Number(e.target.value) }
                              : r
                          ),
                        })
                      }
                    >
                      <option value="">Sequence / task</option>
                      {fo.job?.tasks.map(t => (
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
                          fo.update({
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
                        fo.update({
                          progress: current.payload.progress.map((r, n) =>
                            n === i ? { ...r, note: e.target.value } : r
                          ),
                        })
                      }
                    />
                    <Button
                      variant="outline"
                      onClick={() =>
                        fo.update({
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
                    fo.update({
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
                      void fo.run(async () => {
                        const photos = await Promise.all(
                          files.map(photoFromFile)
                        );
                        fo.setCurrent({
                          ...current,
                          photos: [...current.photos, ...photos],
                        });
                        fo.setDirty(true);
                        fo.setNotice(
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
                    {fo.mutable && !p.documentId && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          fo.setCurrent({
                            ...current,
                            photos: current.photos.filter((_, n) => n !== i),
                          });
                          fo.setDirty(true);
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
        online.
      </p>
    </main>
  );
}
