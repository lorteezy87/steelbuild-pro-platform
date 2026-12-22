import { currentLang, setDeviceLang, t } from "@/lib/i18n";
import { Languages } from "lucide-react";
import { type ReactNode, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Panel } from "@/components/ks/Layout";
import { PhotoFields } from "@/features/photos/PhotoFields";
import { enrollVault, unlockVault, photoFromFile } from "./store";

import { ConflictReview } from "./ConflictReview";
import { useFieldOffline } from "./useFieldOffline";
const selectClass = "h-9 rounded border bg-background px-2 text-sm w-full";
/** A real <label> around its box: the words name the box and tapping them puts the cursor in it. */
function Labeled({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 space-y-1 ${className ?? ""}`}>
      <span className="label-caps block">{label}</span>
      {children}
    </label>
  );
}
const ROW_LABEL = {
  stHours: "Straight time hours",
  otHours: "Overtime hours",
  operatingHours: "Operating hours",
  standbyHours: "Standby hours",
  tons: "Tons",
  pieces: "Pieces",
} as const;
/** Saved times are stored in UTC; show them in the phone's own time. */
function localTime(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}
export default function FieldOffline() {
  const client = trpc.useUtils().client;
  const fo = useFieldOffline({ client });
  const { vault, current } = fo;
  // No signed-in settings here: the language is this device's copy, switched in place.
  const [lang, setLang] = useState(currentLang);
  return (
    <main key={lang} className="space-y-4 p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("Field offline")}</h1>
          <p>
            {t(
              "Write daily reports, crew hours and photos with no signal. They are sent when you tap Send now with a connection. Approval is done online."
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            lang={lang === "es" ? "en" : "es"}
            onClick={() => {
              const next = lang === "es" ? "en" : "es";
              setDeviceLang(next);
              setLang(next);
            }}
          >
            <Languages aria-hidden className="size-4" />
            {lang === "es" ? "English" : "Español"}
          </Button>
          <a className="underline" href="/">
            {t("Back to the app / sign in")}
          </a>
        </div>
      </header>
      <p role="status" className="rounded border p-3">
        {fo.notice
          ? t(fo.notice)
          : t(
              "Set this phone up while you have signal, before you go to the field."
            )}
      </p>
      {!vault ? (
        <Panel
          title={t("Unlock work saved on this device")}
          bodyClassName="p-4 space-y-3"
        >
          <p>
            {t(
              "Use your own phone or tablet and a passphrase only you know. Work saved here is locked with it: if you forget it, unsent work on this device cannot be opened. No job information shows until you unlock."
            )}
          </p>
          <Labeled label={t("Account ID")}>
            <Input
              value={fo.account}
              onChange={e => fo.setAccount(e.target.value)}
              inputMode="numeric"
            />
          </Labeled>
          <Labeled label={t("Device passphrase")}>
            <Input
              type="password"
              value={fo.passphrase}
              onChange={e => fo.setPassphrase(e.target.value)}
              autoComplete="off"
            />
          </Labeled>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={fo.busy}
              onClick={() =>
                void fo.run(async () => {
                  if (navigator.onLine) {
                    const user = await client.auth.me.query().catch(() => null);
                    if (user && user.id !== Number(fo.account))
                      throw new Error(
                        t(
                          "Sign out of the other account first, then unlock this account's saved work."
                        )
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
                    t("Unlocked. Sign in with a connection before you send.")
                  );
                })
              }
            >
              {t("Unlock")}
            </Button>
            <Button
              variant="outline"
              disabled={fo.busy}
              onClick={() =>
                void fo.run(async () => {
                  const user = await fo.verify();
                  if (Number(fo.account) !== user.id)
                    throw new Error(
                      t(
                        "The account ID must be the one you are signed in with."
                      )
                    );
                  const v = await enrollVault(user.id, fo.passphrase);
                  fo.setVault(v);
                  fo.setPassphrase("");
                  await fo.load(v);
                  await fo.prepareShell();
                  fo.setNotice(
                    t(
                      "Offline storage is set up. Load your jobs and save one to this device."
                    )
                  );
                })
              }
            >
              {t("Set up offline storage")}
            </Button>
          </div>
          <p className="text-xs">
            {fo.onlineUser
              ? t("Signed-in account ID: {id}", { id: fo.onlineUser })
              : t(
                  "No verified online account session. Offline unlock is available for an enrolled account."
                )}
          </p>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span>Unlocked account {vault.userId}</span>
            <Button variant="outline" disabled={fo.busy} onClick={fo.lock}>
              {t("Lock")}
            </Button>
            <Button disabled={fo.busy} onClick={() => void fo.run(fo.sync)}>
              {t("Send now")}
            </Button>
            <span className="text-xs">{fo.shell}</span>
          </div>
          <Panel
            title={t("Job saved on this device")}
            bodyClassName="p-4 space-y-3"
          >
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={fo.busy}
                onClick={() =>
                  void fo.run(async () => {
                    await fo.verify();
                    const p = await client.projects.list.query();
                    fo.setServerJobs(p.map(j => ({ id: j.id, name: j.name })));
                    fo.setNotice(t("Choose the job to save on this device."));
                  })
                }
              >
                {t("Load my jobs")}
              </Button>
              <select
                aria-label={t("Selected job")}
                className={selectClass}
                value={fo.jobId || ""}
                onChange={e => {
                  fo.setJobId(Number(e.target.value));
                  if (!fo.dirty) fo.setCurrent(null);
                }}
              >
                <option value="">{t("Choose a job")}</option>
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
                {t("Save job to this device")}
              </Button>
              <Button
                disabled={fo.busy || !fo.jobs.some(j => j.id === fo.jobId)}
                onClick={() => void fo.run(fo.newDraft)}
              >
                {t("New report")}
              </Button>
            </div>
            {fo.jobs.find(j => j.id === fo.jobId) && (
              <p className="text-xs">
                Saved{" "}
                {localTime(fo.jobs.find(j => j.id === fo.jobId)!.cachedAt)}.
                Cached permission/reference data may be stale; the server
                rechecks every operation.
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
                    Save report #{r.id} · {r.reportDate}
                  </Button>
                ))}
            </div>
          </Panel>
          <Panel
            title={t("Saved on this device")}
            bodyClassName="p-3 space-y-2"
          >
            <p className="text-xs">
              {t(
                "Drafts stay here until you tap Ready to send. Once a report is waiting, sending or failed it cannot be edited; Send now tries it again without making a duplicate. Saved work and photos survive closing the browser."
              )}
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
                    {t(
                      "Retained for review. Return to the model and review current report revision/identity before making a new capture."
                    )}
                  </p>
                )}
              </div>
            ))}
            {!fo.drafts.length && !fo.captures.length && (
              <p>{t("No offline work yet.")}</p>
            )}
          </Panel>
          {current && (
            <Panel
              title={`${t("Offline report")} · ${t(current.status)}${fo.dirty ? ` · ${t("unsaved changes")}` : ""}`}
              bodyClassName="p-4 space-y-4"
            >
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={fo.busy || !fo.mutable}
                  onClick={() => void fo.run(() => fo.persist(false))}
                >
                  {t("Save draft")}
                </Button>
                <Button
                  disabled={fo.busy || !fo.mutable}
                  onClick={() => void fo.run(() => fo.persist(true))}
                >
                  {t("Ready to send")}
                </Button>
                <Button variant="outline" onClick={fo.download}>
                  {t("Download a copy")}
                </Button>
                {current.status === "conflict" && (
                  <Button
                    variant="outline"
                    disabled={fo.busy}
                    onClick={() => void fo.run(fo.resolveConflict)}
                  >
                    {t("Use my version")}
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
                      {t("Fix and resend")}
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
                  <Labeled label={t("Report date")}>
                    <Input
                      type="date"
                      value={current.payload.reportDate}
                      onChange={e => fo.update({ reportDate: e.target.value })}
                    />
                  </Labeled>
                  <Labeled label={t("Weather")}>
                    <Input
                      value={current.payload.weather}
                      onChange={e => fo.update({ weather: e.target.value })}
                    />
                  </Labeled>
                  <Labeled label={t("Temperature")}>
                    <Input
                      value={current.payload.temperature}
                      onChange={e => fo.update({ temperature: e.target.value })}
                    />
                  </Labeled>
                </div>
                <Labeled label={t("Foreman")}>
                  <select
                    className={selectClass}
                    value={current.payload.foremanId ?? ""}
                    onChange={e =>
                      fo.update({ foremanId: Number(e.target.value) || null })
                    }
                  >
                    <option value="">{t("Unassigned")}</option>
                    {fo.job?.users.map(u => (
                      <option key={u.id} value={u.id}>
                        {u.name ?? u.id}
                      </option>
                    ))}
                  </select>
                </Labeled>
                {(["workPerformed", "safetyNotes", "delayNotes"] as const).map(
                  (key, i) => (
                    <Labeled
                      key={key}
                      label={t(
                        ["Work performed", "Safety notes", "Delay notes"][i]
                      )}
                    >
                      <Textarea
                        value={current.payload[key]}
                        onChange={e => fo.update({ [key]: e.target.value })}
                      />
                    </Labeled>
                  )
                )}
                <h2 className="font-semibold">{t("Crew hours")}</h2>
                {current.payload.crew.map((c, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-5">
                    <Labeled label={t("Person")} className="text-xs">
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
                        <option value="">{t("Person")}</option>
                        {fo.job?.users.map(u => (
                          <option key={u.id} value={u.id}>
                            {u.name ?? u.id}
                          </option>
                        ))}
                      </select>
                    </Labeled>
                    <Labeled label={t("Task")} className="text-xs">
                      <select
                        aria-label={`Crew ${i + 1} task`}
                        className={selectClass}
                        value={c.taskId ?? ""}
                        onChange={e =>
                          fo.update({
                            crew: current.payload.crew.map((r, n) =>
                              n === i
                                ? {
                                    ...r,
                                    taskId: Number(e.target.value) || null,
                                  }
                                : r
                            ),
                          })
                        }
                      >
                        <option value="">{t("No task")}</option>
                        {fo.job?.tasks.map(t => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </Labeled>
                    {(["stHours", "otHours"] as const).map(k => (
                      <Labeled
                        key={k}
                        label={t(ROW_LABEL[k])}
                        className="text-xs"
                      >
                        <Input
                          aria-label={`${t("Crew")} ${i + 1} ${t(ROW_LABEL[k]).toLowerCase()}`}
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
                      </Labeled>
                    ))}
                    <Button
                      variant="outline"
                      className="self-end"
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
                  {t("Add crew")}
                </Button>
                <h2 className="font-semibold">{t("Equipment hours")}</h2>
                {current.payload.equipment.map((c, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-4">
                    <Labeled label={t("Equipment")} className="text-xs">
                      <select
                        aria-label={`Equipment ${i + 1} unit`}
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
                        <option value="">{t("Equipment")}</option>
                        {fo.job?.equipment.map(u => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </Labeled>
                    {(["operatingHours", "standbyHours"] as const).map(k => (
                      <Labeled
                        key={k}
                        label={t(ROW_LABEL[k])}
                        className="text-xs"
                      >
                        <Input
                          aria-label={`${t("Equipment")} ${i + 1} ${t(ROW_LABEL[k]).toLowerCase()}`}
                          type="number"
                          min={0}
                          max={24}
                          step="0.25"
                          value={c[k]}
                          onChange={e =>
                            fo.update({
                              equipment: current.payload.equipment.map(
                                (r, n) =>
                                  n === i
                                    ? { ...r, [k]: Number(e.target.value) }
                                    : r
                              ),
                            })
                          }
                        />
                      </Labeled>
                    ))}
                    <Button
                      variant="outline"
                      className="self-end"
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
                  {t("Add equipment")}
                </Button>
                <h2 className="font-semibold">{t("Manual production")}</h2>
                <p className="text-xs">
                  {t(
                    "Linked model quantities are managed in the model and preserved by the server. Do not enter them again here."
                  )}
                </p>
                {current.payload.progress.map((p, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-5">
                    <Labeled label={t("Sequence / task")} className="text-xs">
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
                        <option value="">{t("Sequence / task")}</option>
                        {fo.job?.tasks.map(t => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </Labeled>
                    {(["tons", "pieces"] as const).map(k => (
                      <Labeled
                        key={k}
                        label={t(ROW_LABEL[k])}
                        className="text-xs"
                      >
                        <Input
                          aria-label={`${t("Production")} ${i + 1} ${t(ROW_LABEL[k]).toLowerCase()}`}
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
                      </Labeled>
                    ))}
                    <Labeled label={t("Note")} className="text-xs">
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
                    </Labeled>
                    <Button
                      variant="outline"
                      className="self-end"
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
                  {t("Add production")}
                </Button>
                <Labeled label={t("Photos")}>
                  <Input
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
                          t(
                            "Photos added. Tap Save draft or Ready to send to keep them."
                          )
                        );
                      });
                    }}
                  />
                </Labeled>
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
                    <PhotoFields
                      className="my-2 sm:grid-cols-1 [&>*]:sm:col-span-1"
                      value={{
                        location: p.details?.location ?? "",
                        ref: p.details?.ref ?? "",
                        note: p.details?.note ?? "",
                      }}
                      suggestions={[
                        ...new Set(
                          current.photos.flatMap(x =>
                            x.details?.location ? [x.details.location] : []
                          )
                        ),
                      ]}
                      disabled={!fo.mutable || !!p.documentId}
                      onChange={patch => {
                        fo.setCurrent({
                          ...current,
                          photos: current.photos.map((x, n) =>
                            n === i
                              ? { ...x, details: { ...x.details, ...patch } }
                              : x
                          ),
                        });
                        fo.setDirty(true);
                      }}
                    />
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
                        {t("Remove photo")}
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
        {t(
          "Tap Save draft before you close this page. A phone that runs low on space can clear saved work, so download a copy of anything important that has not been sent. Photos can be up to 8 MB each. Reports sent from here arrive as drafts; submit and approve them in the app."
        )}
      </p>
    </main>
  );
}
