import { useEffect, useMemo, useRef, useState } from "react";
import { useFullscreen } from "@/hooks/useFullscreen";
import {
  FullscreenButton,
  FullscreenViewerBar,
} from "@/components/ks/FullscreenButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  buildStairSetDraft,
  stairSetDraftSchema,
  textHash,
  type StairSetDraft,
  type StairSetPage,
} from "@shared/stairSet";
import {
  profileSheets,
  sheetNumber,
  STAIR_PROFILE_TEMPLATE,
  stairProfileSetSchema,
} from "@shared/stairProfiles";
import { flightErrors } from "@shared/stairs";
import { openPdfUrl } from "../drawings/pdf";
import { MD } from "./domain";
import type { ModelApi } from "./data";
import { buildStairSetModel } from "./stairSetModel";
import { View3D, PlanView, type CamView } from "./View3D";

export function StairSetBuilder({
  api,
  openSheet,
}: {
  api: ModelApi;
  openSheet: (id: number, opts?: { rev?: number }) => void;
}) {
  const fsRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(fsRef);
  const storageKey = `steelbuild-stair-set-draft:${api.projectId}`;
  const [restored] = useState(() => {
    try {
      const raw = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      return raw &&
        Number.isInteger(raw.version) &&
        stairSetDraftSchema.safeParse(raw.draft).success
        ? raw
        : null;
    } catch {
      return null;
    }
  });
  const [draft, setDraft] = useState<StairSetDraft | undefined>(
    () => restored?.draft ?? structuredClone(api.cfg.stairSet)
  );
  const [version, setVersion] = useState<number>(
    restored?.version ?? api.job.data?.settings.version ?? 0
  );
  const [dirty, setDirty] = useState(!!restored),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false),
    [progress, setProgress] = useState(""),
    [error, setError] = useState("");
  const [assembly, setAssembly] = useState(0),
    [component, setComponent] = useState(""),
    [min, setMin] = useState(""),
    [max, setMax] = useState("");
  const [picked, setPicked] = useState<string | null>(null),
    [flightId, setFlightId] = useState(""),
    [cam, setCam] = useState<CamView | null>(null),
    [noGL, setNoGL] = useState(false);
  const [appearance, setAppearance] = useState<"review" | "steel" | "sequence">(
      "review"
    ),
    [showSaved, setShowSaved] = useState(false),
    [discard, setDiscard] = useState(false);
  const cancel = useRef(false),
    alive = useRef(true),
    latest = useRef(api);
  latest.current = api;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cancel.current = true;
    };
  }, []);
  useEffect(() => {
    try {
      if (dirty && draft)
        sessionStorage.setItem(storageKey, JSON.stringify({ draft, version }));
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }, [dirty, draft, version, storageKey]);
  useEffect(() => {
    if (!dirty && !busy) {
      setDraft(structuredClone(api.cfg.stairSet));
      setVersion(api.job.data?.settings.version ?? 0);
    }
  }, [api.cfg.stairSet, api.job.data?.settings.version]);
  const visible = showSaved ? api.cfg.stairSet : draft;
  const built = useMemo(
    () =>
      visible
        ? buildStairSetModel(visible, {
            assembly: assembly || undefined,
            component: component || undefined,
            minElevation: min.trim() ? Number(min) : undefined,
            maxElevation: max.trim() ? Number(max) : undefined,
          })
        : null,
    [visible, assembly, component, min, max]
  );
  const selected = picked ? built?.details[picked] : null;
  const flights = draft?.assemblies.flatMap(a => a.flights) ?? [];
  const editing = flights.find(f => f.flight.id === flightId);
  const stale =
    visible?.sources.filter(s => {
      const current = api.sheets.find(p => p.id === s.sheetId);
      return !current || MD.curRev(current)?.n !== s.rev;
    }) ?? [];
  const profiles = api.cfg.stairProfiles;
  const wanted = profileSheets(profiles);
  const matching = api.sheets.filter(s =>
    wanted.includes(sheetNumber(s.sheet))
  );
  const download = (name: string, value: unknown) => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2) + "\n"], {
        type: "application/json",
      })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  };
  const importProfile = async (file: File | undefined) => {
    if (!file || !api.canEdit || busy || saving) return;
    if (dirty)
      return void toast.error(
        "Save or discard the generated draft before changing the layout profile."
      );
    let parsed;
    try {
      parsed = stairProfileSetSchema.safeParse(JSON.parse(await file.text()));
    } catch {
      return void toast.error("That file is not valid JSON.");
    }
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return void toast.error(
        `Layout profile not imported. ${issue.path.join(".") || "File"}: ${issue.message}`
      );
    }
    // Component identities carry the set's key; a different key would orphan verified pieces.
    if (api.cfg.stairSet && api.cfg.stairSet.ns !== parsed.data.ns)
      return void toast.error(
        `This job's saved stairs use the key "${api.cfg.stairSet.ns}". Import a profile with the same key, so verified pieces keep their records.`
      );
    setSaving(true);
    try {
      const now = latest.current,
        expected = now.job.data?.settings.version ?? 0;
      const ok = await now.saveSettings(
        { ...now.cfg, stairProfiles: parsed.data },
        expected
      );
      if (ok) {
        setVersion(expected + 1);
        toast.success(
          `Stair layout profile saved: ${parsed.data.profiles.length} stair(s), ${profileSheets(parsed.data).length} sheets.`
        );
      }
    } finally {
      setSaving(false);
    }
  };
  const edit = (update: (copy: StairSetDraft) => void) => {
    if (!api.canEdit || !draft || busy || saving || showSaved) return;
    const copy = structuredClone(draft);
    update(copy);
    setDraft(copy);
    setDirty(true);
  };
  const generate = async () => {
    if (!api.canEdit || busy || saving) return;
    cancel.current = false;
    setBusy(true);
    setError("");
    setProgress("Reading the current stair drawings…");
    const initialVersion = latest.current.job.data?.settings.version ?? 0;
    const pages: StairSetPage[] = [],
      errors: string[] = [];
    try {
      for (let i = 0; i < matching.length; i++) {
        if (cancel.current)
          throw new Error("Cancelled. Your previous model is unchanged.");
        const sheet = matching[i],
          rev = MD.curRev(sheet);
        setProgress(
          `${i + 1}/${matching.length} · ${sheet.sheet} · Rev ${rev?.n ?? "—"}`
        );
        if (!rev?.pdf) {
          errors.push(`${sheet.sheet}: no readable PDF attached.`);
          continue;
        }
        let doc: Awaited<ReturnType<typeof openPdfUrl>> | undefined;
        try {
          doc = await openPdfUrl(rev.pdf);
          if (doc.numPages > 200)
            throw new Error("PDF exceeds the 200-page reconstruction limit.");
          for (let page = 1; page <= doc.numPages; page++) {
            if (cancel.current) throw new Error("Cancelled");
            if (pages.length >= 200)
              throw new Error(
                "Drawing set exceeds the 200-page reconstruction limit."
              );
            const pg = await doc.getPage(page),
              text = await pg.getTextContent();
            const items = text.items.filter(t => "str" in t);
            const parts = items.map(t => ("str" in t ? t.str : ""));
            // Include positions in source identity so moved labels invalidate retained overrides.
            const geometryHash = textHash(
              JSON.stringify(
                items.map(t =>
                  "transform" in t
                    ? [t.str, t.transform, t.width, t.height]
                    : null
                )
              )
            );
            pages.push({
              sheetId: sheet.id,
              sheet: sheet.sheet,
              rev: rev.n,
              page,
              parts,
              geometryHash,
            });
            pg.cleanup();
            await new Promise(resolve => setTimeout(resolve, 0));
          }
        } catch (e) {
          if (cancel.current) throw e;
          errors.push(
            `${sheet.sheet}: ${e instanceof Error ? e.message : "Drawing could not be read"}`
          );
        } finally {
          if (doc) await doc.destroy();
        }
      }
      if (cancel.current)
        throw new Error("Cancelled. Your previous model is unchanged.");
      if (!profiles)
        throw new Error("Import this job's stair layout profile first.");
      const next = buildStairSetDraft(profiles, pages, draft);
      next.issues.push(...errors);
      next.completeSources = next.completeSources && !errors.length;
      if (alive.current) {
        setDraft(next);
        setVersion(initialVersion);
        setDirty(true);
        setShowSaved(false);
        setAssembly(0);
        setPicked(null);
        setFlightId("");
        setMin("");
        setMax("");
        setComponent("");
        setCam({ v: "fit", n: Date.now() });
        setProgress(
          `Built ${next.assemblies.length} assemblies from ${next.sources.length} pages. Review estimates, then Save.`
        );
      }
    } catch (e) {
      if (alive.current)
        setError(
          cancel.current
            ? "Cancelled. Your previous model is unchanged."
            : e instanceof Error
              ? e.message
              : "Reconstruction failed."
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const save = async () => {
    if (!draft || !api.canEdit || busy || saving) return;
    const valid = stairSetDraftSchema.safeParse(draft);
    if (!valid.success) {
      toast.error(valid.error.issues[0].message);
      return;
    }
    const invalid = flights.find(f => flightErrors(f.flight).length);
    if (invalid) {
      toast.error(
        `${invalid.flight.name}: ${flightErrors(invalid.flight).join("; ")}`
      );
      return;
    }
    setSaving(true);
    try {
      const ok = await latest.current.saveSettings(
        { ...latest.current.cfg, stairSet: draft },
        version
      );
      if (ok) {
        setVersion(version + 1);
        setDirty(false);
        toast.success(
          "Generated stair assemblies saved. Manual stairs preserved."
        );
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Automatic stair assemblies</h2>
          <p className="text-sm text-muted-foreground">
            {profiles
              ? `Build ${profiles.profiles.map(p => p.name).join(", ")} together from the current stair sheets, with visible estimates.`
              : "Import a stair layout profile for this job, then build its stairs from the current sheets."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!api.canEdit || busy || saving || !matching.length}
            onClick={() => void generate()}
          >
            {busy ? "Reading drawings…" : "Build all stairs"}
          </Button>
          {busy && (
            <Button
              variant="outline"
              onClick={() => {
                cancel.current = true;
                setProgress("Cancelling after the current PDF operation…");
              }}
            >
              Cancel build
            </Button>
          )}
          <Button
            disabled={!api.canEdit || !dirty || busy || saving || showSaved}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : dirty ? "Save generated model" : "Saved"}
          </Button>
          {dirty && (
            <Button
              variant="outline"
              disabled={busy || saving}
              onClick={() => setDiscard(true)}
            >
              Discard draft
            </Button>
          )}
        </div>
      </div>
      {discard && (
        <div role="alert" className="rounded border p-3 text-sm">
          Discard this unsaved generated draft and restore the saved assembly?
          <div className="mt-2 flex gap-2">
            <Button
              onClick={() => {
                setDraft(structuredClone(api.cfg.stairSet));
                setVersion(api.job.data?.settings.version ?? 0);
                setDirty(false);
                setDiscard(false);
                setPicked(null);
              }}
            >
              Discard unsaved draft
            </Button>
            <Button variant="outline" onClick={() => setDiscard(false)}>
              Keep editing
            </Button>
          </div>
        </div>
      )}
      <p className="rounded border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
        <b>Estimated reconstruction.</b> This uses a layout profile made for
        this job’s stair sheets, checked against the drawing text. Flight
        association and placement, shared landing footprints, supports and rail
        details are estimated—not verified BIM or fabrication geometry. Orange
        marks estimated geometry. Side-by-side spacing is a display arrangement,
        not building coordinates.
      </p>
      <div className="flex flex-wrap items-center gap-2 rounded border border-[var(--ks-rule)] p-3 text-sm">
        <span className="mr-auto">
          <b>Stair layout profile:</b>{" "}
          {profiles
            ? `${profiles.title} · ${profiles.profiles.length} stair(s) · ${wanted.length} sheets named`
            : "none yet. A profile lists each stair's sheets, levels and riser counts."}
        </span>
        {api.canEdit && (
          <label
            className={`cursor-pointer rounded border border-[var(--ks-rule)] px-3 py-1.5 font-medium ${busy || saving ? "pointer-events-none opacity-50" : ""}`}
          >
            {profiles ? "Replace profile" : "Import profile"}
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              disabled={busy || saving}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                void importProfile(file);
              }}
            />
          </label>
        )}
        {profiles && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              download(`${profiles.ns}-stair-layout-profile.json`, profiles)
            }
          >
            Download profile
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            download(
              "stair-layout-profile-template.json",
              STAIR_PROFILE_TEMPLATE
            )
          }
        >
          Download blank template
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {matching.length} of {wanted.length} profile sheets found in this job.{" "}
        {busy ? "" : "No paid AI service is used."}{" "}
        {dirty ? "Unsaved draft (retained in this browser tab)." : ""}
      </p>
      {progress && (
        <p role="status" className="text-sm">
          {progress}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {!!stale.length && (
        <p role="alert" className="rounded border border-amber-500 p-2 text-sm">
          {stale.length} saved source pages have changed revision or are
          missing. Rebuild before relying on this model; retained geometry may
          be obsolete.
        </p>
      )}
      {visible && (
        <>
          <div className="flex flex-wrap gap-3 rounded border p-3 text-sm">
            <b>{visible.assemblies.length}/3 stair assemblies</b>
            <span>
              {visible.assemblies.reduce((n, a) => n + a.flights.length, 0)}{" "}
              flights
            </span>
            <span>
              {visible.assemblies.reduce((n, a) => n + a.landings.length, 0)}{" "}
              shared landings
            </span>
            <span>{visible.sources.length}/37 source pages</span>
            <span>
              {visible.completeSources
                ? "All expected sheets read"
                : "Incomplete source coverage"}
            </span>
            <span>All placements need review</span>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">
              Assembly
              <select
                aria-label="Stair assembly"
                className="block rounded border bg-background p-2"
                value={assembly}
                onChange={e => {
                  setAssembly(Number(e.target.value));
                  setPicked(null);
                  setCam({ v: "fit", n: Date.now() });
                }}
              >
                <option value={0}>All three · display layout</option>
                {visible.assemblies.map(a => (
                  <option key={a.number} value={a.number}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Components
              <select
                aria-label="Stair components"
                className="block rounded border bg-background p-2"
                value={component}
                onChange={e => setComponent(e.target.value)}
              >
                {[
                  "",
                  "Stringers",
                  "Treads",
                  "Landings",
                  "Railings",
                  "Supports",
                  "Connections",
                ].map(c => (
                  <option key={c} value={c}>
                    {c || "All components"}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Min elevation (ft)
              <Input
                className="w-28"
                type="number"
                value={min}
                onChange={e => setMin(e.target.value)}
              />
            </label>
            <label className="text-xs">
              Max elevation (ft)
              <Input
                className="w-28"
                type="number"
                value={max}
                onChange={e => setMax(e.target.value)}
              />
            </label>
            <label className="text-xs">
              Appearance
              <select
                aria-label="Stair appearance"
                className="block rounded border bg-background p-2"
                value={appearance}
                onChange={e =>
                  setAppearance(e.target.value as typeof appearance)
                }
              >
                <option value="review">Estimated geometry · orange</option>
                <option value="steel">Materials · estimates still apply</option>
                <option value="sequence">
                  Component colors · estimates still apply
                </option>
              </select>
            </label>
            {api.cfg.stairSet && (
              <label className="flex gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={showSaved}
                  onChange={e => {
                    setShowSaved(e.target.checked);
                    setPicked(null);
                  }}
                />
                Compare saved model
              </label>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              {(["fit", "top", "front", "side", "3d"] as const).map(v => (
                <Button
                  key={v}
                  variant="outline"
                  size="sm"
                  onClick={() => setCam({ v, n: Date.now() })}
                >
                  {v === "3d" ? "Perspective" : v[0].toUpperCase() + v.slice(1)}
                </Button>
              ))}
              <span className="self-center text-xs">
                {built?.model.pieces.length ?? 0} visible components · select a
                component for evidence
              </span>
              <FullscreenButton active={fs.active} onToggle={fs.toggle} />
            </div>
            <div
              ref={fsRef}
              data-fs-bare
              className="relative h-[clamp(320px,calc(100vh-260px),1600px)] overflow-hidden rounded-lg border"
            >
              <FullscreenViewerBar
                active={fs.active}
                onExit={fs.exit}
                views={(["fit", "top", "front", "side", "3d"] as const).map(
                  v => ({
                    label:
                      v === "3d"
                        ? "Perspective"
                        : v[0].toUpperCase() + v.slice(1),
                    onClick: () => setCam({ v, n: Date.now() }),
                  })
                )}
              />
              {!built?.model.pieces.length ? (
                <div className="grid h-full place-items-center">
                  No components in these filters.
                </div>
              ) : noGL ? (
                <PlanView model={built.model} sel={picked} onPick={setPicked} />
              ) : (
                <View3D
                  model={built.model}
                  sel={picked}
                  onPick={setPicked}
                  colorBy={appearance}
                  view={cam}
                  label="Automatic stair assemblies"
                  onNoGL={() => setNoGL(true)}
                />
              )}
            </div>
            {selected && (
              <section className="rounded border p-3 text-sm">
                <h3 className="font-semibold">{selected.name} · estimated</h3>
                {selected.hold && (
                  <p className="text-amber-700 dark:text-amber-400">
                    This assembly's source includes HOLD / ON HOLD notes. Check
                    affected railing/cable scope.
                  </p>
                )}
                <ul className="list-disc pl-5">
                  {selected.estimates.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
                <details>
                  <summary>Drawing evidence</summary>
                  {selected.supported.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                  <p>{selected.refs.join("; ")}</p>
                </details>
                {selected.flightId && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setFlightId(selected.flightId!)}
                  >
                    Edit this flight
                  </Button>
                )}
                {picked && !showSaved && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(["dx", "dy", "dz"] as const).map(key => (
                      <label key={key} className="text-xs">
                        Component {key} offset (ft)
                        <Input
                          type="number"
                          step="any"
                          className="w-32"
                          disabled={!api.canEdit || busy || saving}
                          value={draft?.overrides[picked]?.[key] ?? 0}
                          onChange={e =>
                            edit(d => {
                              d.overrides[picked] = {
                                ...(d.overrides[picked] ?? {
                                  dx: 0,
                                  dy: 0,
                                  dz: 0,
                                }),
                                [key]: Number(e.target.value),
                              };
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
          <details open>
            <summary className="cursor-pointer font-semibold">
              Review estimates and drawing conflicts
            </summary>
            <div className="mt-2 max-h-72 overflow-auto rounded border p-3 text-sm">
              {visible.issues.map((issue, i) => (
                <p className="mb-2" key={i}>
                  {issue}
                </p>
              ))}
              {visible.assemblies.map(a => (
                <div className="mb-3" key={a.number}>
                  <b>{a.name}</b>
                  {a.issues.map((issue, i) => (
                    <p key={i}>{issue}</p>
                  ))}
                </div>
              ))}
            </div>
          </details>
          <details>
            <summary className="cursor-pointer font-semibold">
              Flight dimensions and overrides
            </summary>
            <p className="my-2 text-xs">
              Generated values can be corrected here. Editing a flight
              invalidates its component offsets and does not move shared
              platforms automatically; inspect connections and use component
              offsets as needed.
            </p>
            <select
              aria-label="Generated flight"
              className="w-full rounded border bg-background p-2"
              value={flightId}
              onChange={e => setFlightId(e.target.value)}
            >
              <option value="">Choose a flight to review</option>
              {flights.map(f => (
                <option key={f.flight.id} value={f.flight.id}>
                  {f.flight.name} · {f.flight.bottom?.toFixed(3)} →{" "}
                  {f.flight.top?.toFixed(3)} ft{f.edited ? " · overridden" : ""}
                </option>
              ))}
            </select>
            {editing && (
              <div className="space-y-3">
                <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
                  {(
                    [
                      "run",
                      "width",
                      "bottom",
                      "top",
                      "risers",
                      "x",
                      "y",
                      "heading",
                    ] as const
                  ).map(key => (
                    <label className="text-xs" key={key}>
                      {key} (
                      {key === "risers"
                        ? "count"
                        : key === "heading"
                          ? "degrees"
                          : "ft"}
                      )
                      <Input
                        type="number"
                        step="any"
                        value={editing.flight[key] ?? ""}
                        disabled={!api.canEdit || busy || saving || showSaved}
                        onChange={e =>
                          edit(d => {
                            const f = d.assemblies
                              .flatMap(a => a.flights)
                              .find(f => f.flight.id === flightId)!;
                            f.flight[key] =
                              e.target.value === ""
                                ? (null as never)
                                : Number(e.target.value);
                            f.edited = true;
                            f.flight.confirmed = false;
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <p className="text-red-600 dark:text-red-400 text-xs">
                  {flightErrors(editing.flight).join("; ")}
                </p>
                {editing.supported.map((s, i) => (
                  <p className="text-xs" key={i}>
                    {s}
                  </p>
                ))}
                {editing.estimates.map((s, i) => (
                  <p
                    className="text-xs text-amber-700 dark:text-amber-400"
                    key={i}
                  >
                    {s}
                  </p>
                ))}
              </div>
            )}
          </details>
          <details>
            <summary className="cursor-pointer font-semibold">
              Source sheets and revisions
            </summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {visible.sources.map(s => (
                <Button
                  key={`${s.sheetId}:${s.rev}:${s.page}`}
                  size="sm"
                  variant="outline"
                  onClick={() => openSheet(s.sheetId, { rev: s.rev })}
                >
                  {s.sheet} · Rev {s.rev} · p{s.page}
                </Button>
              ))}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
