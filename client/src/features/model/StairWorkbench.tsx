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
  flightErrors,
  elevationFromNote,
  runFromNote,
  riseFromNote,
  flightWarnings,
  tracePlanFlight,
  returnFlight,
  type PlanPoint,
  newFlight,
  stairEvidence,
  stairFlightsSchema,
  type StairFlight,
} from "@shared/stairs";
import { openPdfUrl } from "../drawings/pdf";
import { MD } from "./domain";
import type { ModelApi } from "./data";
import { buildStairs } from "./stairModel";
import { StairFlightForm } from "./StairFlightForm";
import { View3D, PlanView, type CamView } from "./View3D";

export function StairWorkbench({
  api,
  openSheet,
}: {
  api: ModelApi;
  openSheet: (id: number, opts?: { rev?: number }) => void;
}) {
  const fsRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(fsRef);
  const draftKey = `steelbuild-stair-draft:${api.projectId}`;
  const [restored] = useState(() => {
    try {
      const d = JSON.parse(sessionStorage.getItem(draftKey) || "null");
      return d &&
        Number.isInteger(d.version) &&
        stairFlightsSchema.safeParse(d.flights).success
        ? d
        : null;
    } catch {
      return null;
    }
  });
  const [flights, setFlights] = useState<StairFlight[]>(() =>
    structuredClone(restored?.flights ?? api.cfg.stairs ?? [])
  );
  const [version, setVersion] = useState<number>(
    restored?.version ?? api.job.data?.settings.version ?? 0
  );
  const [selected, setSelected] = useState(flights[0]?.id ?? "");
  const [dirty, setDirty] = useState(!!restored),
    [saving, setSaving] = useState(false);
  const [sheetId, setSheetId] = useState(
    api.sheets.find(s => /STAIR.*PLAN/i.test(s.title))?.id ??
      api.sheets[0]?.id ??
      0
  );
  const [page, setPage] = useState(1),
    [pages, setPages] = useState(1);
  const [image, setImage] = useState(""),
    [reading, setReading] = useState(false),
    [error, setError] = useState("");
  const [evidence, setEvidence] = useState<ReturnType<
    typeof stairEvidence
  > | null>(null);
  const [trace, setTrace] = useState<[number, number][]>([]);
  const [reference, setReference] = useState<PlanPoint[]>([]);
  const [traceMode, setTraceMode] = useState<"flight" | "reference">("flight");
  const [planSize, setPlanSize] = useState<PlanPoint>([1, 1]);
  const [calibration, setCalibration] = useState({
    length: 0,
    x: 0,
    y: 0,
    heading: 0,
  });
  const [returnGap, setReturnGap] = useState(0);
  const [cam, setCam] = useState<CamView | null>(null),
    [noGL, setNoGL] = useState(false);
  const [visible, setVisible] = useState<"all" | "selected">("all");
  const [picked, setPicked] = useState<string | null>(null);
  const [color, setColor] = useState<"steel" | "sequence" | "review">("steel");
  useEffect(() => {
    try {
      if (dirty)
        sessionStorage.setItem(draftKey, JSON.stringify({ flights, version }));
      else sessionStorage.removeItem(draftKey);
    } catch {
      /* The visible unsaved indicator remains when browser storage is unavailable. */
    }
  }, [dirty, flights, version, draftKey]);
  const latest = useRef(api);
  latest.current = api;
  const sheet = api.sheets.find(s => s.id === sheetId),
    rev = sheet ? MD.curRev(sheet) : null;
  const current = flights.find(f => f.id === selected);
  useEffect(() => {
    setTrace([]);
  }, [selected]);
  const model = useMemo(
    () =>
      buildStairs(
        visible === "selected"
          ? flights.filter(f => f.id === selected)
          : flights
      ),
    [flights, selected, visible]
  );
  useEffect(() => {
    const stop = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [dirty]);
  useEffect(() => {
    let cancelled = false;
    let doc: Awaited<ReturnType<typeof openPdfUrl>> | null = null;
    setImage("");
    setEvidence(null);
    setTrace([]);
    setReference([]);
    setCalibration({ length: 0, x: 0, y: 0, heading: 0 });
    setTraceMode("flight");
    setError("");
    if (!rev?.pdf) {
      setReading(false);
      setError("Attach a PDF to this sheet to read notes and trace flights.");
      return;
    }
    setReading(true);
    void (async () => {
      try {
        doc = await openPdfUrl(rev.pdf!);
        if (cancelled) return;
        setPages(doc.numPages);
        const pg = await doc.getPage(Math.min(page, doc.numPages));
        const text = await pg.getTextContent();
        const notes = stairEvidence(
          text.items.map(t => ("str" in t ? t.str : ""))
        );
        const base = pg.getViewport({ scale: 1 });
        const vp = pg.getViewport({ scale: Math.min(2, 1800 / base.width) });
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        await pg.render({
          canvasContext: canvas.getContext("2d")!,
          viewport: vp,
        }).promise;
        if (!cancelled) {
          setEvidence(notes);
          setPlanSize([base.width, base.height]);
          setImage(canvas.toDataURL("image/png"));
        }
        pg.cleanup();
      } catch (e) {
        if (!cancelled)
          setError(
            e instanceof Error ? e.message : "Drawing could not be read"
          );
      } finally {
        if (!cancelled) setReading(false);
        if (doc) void doc.destroy();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rev?.pdf, page]);
  const patch = (values: Partial<StairFlight>) => {
    if (!api.canEdit) return;
    setFlights(all =>
      all.map(f =>
        f.id === selected
          ? {
              ...f,
              ...values,
              confirmed:
                values.confirmed === true &&
                !flightWarnings({ ...f, ...values }).length,
            }
          : f
      )
    );
    setDirty(true);
  };
  const add = () => {
    if (flights.length >= 60) return;
    const f = newFlight();
    f.name = `Flight ${flights.length + 1}`;
    f.sheetId = sheetId;
    f.rev = rev?.n ?? null;
    f.page = page;
    f.source = sheet ? `${sheet.sheet} Rev ${rev?.n ?? "—"} p${page}` : "";
    setFlights([...flights, f]);
    setSelected(f.id);
    setDirty(true);
    setTrace([]);
  };
  const save = async () => {
    const valid = stairFlightsSchema.safeParse(flights);
    if (!valid.success) {
      toast.error(valid.error.issues[0].message);
      return;
    }
    setSaving(true);
    const ok = await api.saveSettings(
      { ...latest.current.cfg, stairs: flights },
      version
    );
    setSaving(false);
    if (ok) {
      setDirty(false);
      setVersion(version + 1);
      toast.success("Stair model saved.");
    }
  };
  const errors = current ? flightErrors(current) : [];
  const warnings = current ? flightWarnings(current) : [];
  const point = (p: PlanPoint): PlanPoint => [
    p[0] * planSize[0],
    p[1] * planSize[1],
  ];
  const measured =
    reference.length === 2 && trace.length === 2
      ? tracePlanFlight(
          { ...calibration, a: point(reference[0]), b: point(reference[1]) },
          point(trace[0]),
          point(trace[1])
        )
      : null;
  const noteSource = (note: string) =>
    `${current?.source || ""}\n${sheet?.sheet} Rev ${rev?.n} p${page}: ${note}`.slice(
      -1000
    );
  const appendFlight = (f: StairFlight) => {
    setFlights([...flights, f]);
    setSelected(f.id);
    setDirty(true);
    setTrace([]);
  };
  const stale = current?.sheetId
    ? api.sheets.find(s => s.id === current.sheetId)
    : null;
  const isStale = stale && MD.curRev(stale)?.n !== current?.rev;
  const chooseNote = (note: string) => {
    if (current)
      patch({
        source:
          `${current.source}\n${sheet?.sheet} Rev ${rev?.n} p${page}: ${note}`.slice(
            0,
            1000
          ),
      });
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Stair builder</h2>
          <p className="text-sm text-muted-foreground">
            One flight at a time: heights from the section, size from the plan,
            then check it against the picture.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!api.canEdit || flights.length >= 60}
            onClick={add}
          >
            Add flight
          </Button>
          {dirty && (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => {
                if (
                  window.confirm(
                    "Discard the local draft and reload the saved stair model?"
                  )
                ) {
                  setFlights(structuredClone(api.cfg.stairs ?? []));
                  setVersion(api.job.data?.settings.version ?? 0);
                  setSelected(api.cfg.stairs?.[0]?.id ?? "");
                  setDirty(false);
                }
              }}
            >
              Reload saved
            </Button>
          )}
          <Button
            disabled={!api.canEdit || !dirty || saving}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : dirty ? "Save stair model" : "Saved"}
          </Button>
        </div>
      </div>
      <details
        className="rounded border bg-muted/40 p-3 text-xs"
        open={flights.length === 0}
      >
        <summary className="cursor-pointer text-sm font-medium">
          How to build a stair (5 steps)
        </summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            <b>Add flight.</b> One flight is one straight run of steps between
            two landings or floors. Name it so the crew knows it (stair, levels,
            stringer mark).
          </li>
          <li>
            <b>Heights.</b> Open the stair section or elevation sheet. Type the
            bottom and top elevations and the number of risers exactly as
            printed, for example 31'-6" and 47'-0".
          </li>
          <li>
            <b>Size.</b> Open the stair plan sheet. Type the run (nosing to
            nosing) and the clear width. The builder shows the riser and tread
            it works out to; compare them with the drawing.
          </li>
          <li>
            <b>Next flight.</b> Use <i>Continue from top</i> for a straight
            stair or <i>switchback</i> for a return flight. Position and bottom
            elevation are filled in for you.
          </li>
          <li>
            <b>Check and save.</b> Compare the 3D picture with the drawing, tick
            the checked box, and press Save stair model.
          </li>
        </ol>
        <p className="mt-2 text-muted-foreground">
          Each box says which sheet to look on and what the callout looks like.
          The drawing panel lists the dimensions it could read from the sheet;
          press a button there to fill a box. Nothing is filled in without you
          choosing it. Treads, rails and landing thickness in the picture are
          illustrative, and stairs here are separate from the framing lift list.
        </p>
      </details>
      <div className="grid gap-4 xl:grid-cols-2">
        <section className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap gap-2">
            <label className="flex-1 text-xs">
              Source drawing
              <select
                aria-label="Stair source drawing"
                className="mt-1 w-full rounded border bg-background p-2"
                value={sheetId}
                onChange={e => {
                  setSheetId(Number(e.target.value));
                  setPage(1);
                }}
              >
                {api.sheets.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.sheet} · {s.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Page
              <Input
                aria-label="Source page"
                className="mt-1 w-20"
                type="number"
                min={1}
                max={pages}
                value={page}
                onChange={e =>
                  setPage(
                    Math.max(1, Math.min(pages, Number(e.target.value) || 1))
                  )
                }
              />
            </label>
          </div>
          {reading && <p role="status">Reading drawing locally…</p>}
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          {image && (
            <>
              <p className="text-xs text-muted-foreground">
                Calibrate within ONE plan view using a known dimension. Point 1
                is the reference origin; heading is the direction from point 1
                to point 2 in the model (0° = +X, 90° = +Y). Then trace the
                bottom and top of a flight. Recalibrate for a different detail
                or scale.
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>
                  Click mode
                  <select
                    aria-label="Plan click mode"
                    className="block w-full rounded border bg-background p-2"
                    value={traceMode}
                    onChange={e => {
                      setTraceMode(e.target.value as typeof traceMode);
                      setTrace([]);
                    }}
                  >
                    <option value="reference">
                      Reference dimension (2 points)
                    </option>
                    <option value="flight">
                      Flight centreline (bottom → top)
                    </option>
                  </select>
                </label>
                {(
                  [
                    ["length", "Reference length (ft)"],
                    ["x", "Reference point 1 X (ft)"],
                    ["y", "Reference point 1 Y (ft)"],
                    ["heading", "Reference heading (°)"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <Input
                      type="number"
                      step="any"
                      value={calibration[key]}
                      onChange={e =>
                        setCalibration({
                          ...calibration,
                          [key]: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              <div
                className="relative bg-white"
                onClick={e => {
                  if (!current || !api.canEdit) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  const pt: [number, number] = [
                    (e.clientX - box.left) / box.width,
                    (e.clientY - box.top) / box.height,
                  ];
                  if (traceMode === "reference") {
                    setReference(
                      reference.length === 1 ? [reference[0], pt] : [pt]
                    );
                    setTrace([]);
                    return;
                  }
                  const next = trace.length === 1 ? [trace[0], pt] : [pt];
                  setTrace(next);
                }}
              >
                <img
                  src={image}
                  alt={`${sheet?.sheet} page ${page}; click two points to trace uphill direction`}
                  className="w-full cursor-crosshair"
                />
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  {reference.length === 2 && (
                    <line
                      x1={reference[0][0] * 100}
                      y1={reference[0][1] * 100}
                      x2={reference[1][0] * 100}
                      y2={reference[1][1] * 100}
                      stroke="#2563eb"
                      strokeWidth="0.4"
                    />
                  )}
                  {reference.map((p, i) => (
                    <circle
                      key={`ref${i}`}
                      cx={p[0] * 100}
                      cy={p[1] * 100}
                      r="0.8"
                      fill="#2563eb"
                    />
                  ))}
                  {trace.length === 2 && (
                    <line
                      x1={trace[0][0] * 100}
                      y1={trace[0][1] * 100}
                      x2={trace[1][0] * 100}
                      y2={trace[1][1] * 100}
                      stroke="#ea580c"
                      strokeWidth="0.4"
                    />
                  )}
                  {trace.map((p, i) => (
                    <circle
                      key={i}
                      cx={p[0] * 100}
                      cy={p[1] * 100}
                      r="0.8"
                      fill={i ? "#16a34a" : "#ea580c"}
                    />
                  ))}
                </svg>
              </div>
              <p className="text-xs">
                Blue: reference dimension ({reference.length}/2 points).
                Orange/green: flight ({trace.length}/2 points).{" "}
                {measured &&
                  `Measured run ${measured.run.toFixed(3)} ft; start (${measured.x.toFixed(3)}, ${measured.y.toFixed(3)}); heading ${measured.heading.toFixed(2)}°.`}
              </p>
              {measured &&
                current?.run != null &&
                Math.abs(measured.run - current.run) * 12 > 0.5 && (
                  <p role="status" className="text-xs text-amber-700">
                    Traced run differs from the entered run by{" "}
                    {(Math.abs(measured.run - current.run) * 12).toFixed(2)}{" "}
                    inches. Check endpoints and scale; prefer the printed
                    dimension.
                  </p>
                )}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || !api.canEdit || !measured}
                  onClick={() => {
                    if (measured)
                      patch({
                        x: measured.x,
                        y: measured.y,
                        heading: measured.heading,
                        sheetId,
                        rev: rev?.n ?? null,
                        page,
                        source: noteSource(
                          `calibrated position; ${calibration.length} ft reference; printed run retained`
                        ),
                      });
                  }}
                >
                  Use position + heading
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !current ||
                    !api.canEdit ||
                    !measured ||
                    measured.run < 0.5 ||
                    measured.run > 100
                  }
                  onClick={() => {
                    if (measured)
                      patch({
                        ...measured,
                        sheetId,
                        rev: rev?.n ?? null,
                        page,
                        source: noteSource(
                          `calibrated trace; ${calibration.length} ft reference; run ${measured.run.toFixed(4)} ft (verify)`
                        ),
                      });
                  }}
                >
                  Use position + measured run
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || !api.canEdit || trace.length !== 2}
                  onClick={() => {
                    const a = point(trace[0]),
                      b = point(trace[1]);
                    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) return;
                    patch({
                      heading:
                        (Math.atan2(a[1] - b[1], b[0] - a[0]) * 180) / Math.PI,
                      source: noteSource(
                        "uncalibrated direction only; verify model orientation"
                      ),
                    });
                  }}
                >
                  Use page direction only
                </Button>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => openSheet(sheetId, { rev: rev?.n })}
              >
                Open full drawing
              </Button>
            </>
          )}
          {evidence && (
            <details open>
              <summary className="cursor-pointer text-sm font-medium">
                Drawing evidence · {sheet?.sheet}
              </summary>
              <p className="my-2 text-xs">
                Click a note to attach it to the selected flight’s source
                record. Check its view and meaning before entering dimensions.
              </p>
              {!evidence.hasText && (
                <p className="text-xs">
                  Scanned page: trace visually and enter printed dimensions.
                  Automatic structural recognition is unavailable for scans.
                </p>
              )}
              {evidence.hold && (
                <p className="text-xs text-amber-700">
                  This sheet contains an ON HOLD note. Check the affected scope.
                </p>
              )}
              <div className="max-h-52 overflow-auto space-y-2">
                {[
                  ["Elevation notes", evidence.elevations],
                  ["Tread/run notes", evidence.runs],
                  ["Total-rise notes", evidence.rises],
                  ["Riser counts", evidence.risers.map(n => `${n} risers`)],
                ].map(([label, notes]) => (
                  <div key={String(label)}>
                    <b className="text-xs">{label}</b>
                    <div className="flex flex-wrap gap-1">
                      {(notes as string[]).map((note, i) => (
                        <button
                          key={i}
                          disabled={!current || !api.canEdit}
                          className="rounded border px-2 py-1 text-xs text-left hover:bg-muted disabled:opacity-50"
                          onClick={() => chooseNote(note)}
                        >
                          {note}
                        </button>
                      ))}
                      {!(notes as string[]).length && (
                        <span className="text-xs text-muted-foreground">
                          None recognized
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 space-y-2">
                {evidence.elevations.map((note, i) => (
                  <div
                    key={i}
                    className="flex flex-wrap items-center gap-2 text-xs"
                  >
                    <span>{note}</span>
                    {(["bottom", "top"] as const).map(key => (
                      <button
                        key={key}
                        className="rounded border px-2 py-1"
                        disabled={
                          !current ||
                          !api.canEdit ||
                          elevationFromNote(note) == null
                        }
                        onClick={() => {
                          const value = elevationFromNote(note);
                          if (value != null)
                            patch({
                              [key]: value,
                              source:
                                `${current?.source}\n${sheet?.sheet} Rev ${rev?.n} p${page}: ${key} ${note}`.slice(
                                  0,
                                  1000
                                ),
                            });
                        }}
                      >
                        Use as {key}
                      </button>
                    ))}
                  </div>
                ))}
                {evidence.runs.map((note, i) => (
                  <button
                    key={i}
                    disabled={!current || !api.canEdit || !runFromNote(note)}
                    className="block rounded border px-2 py-1 text-left text-xs"
                    onClick={() => {
                      const value = runFromNote(note);
                      if (value)
                        patch({
                          run: value.run,
                          risers: current?.risers ?? value.risers,
                          measuredTread: (value.run * 12) / (value.risers - 1),
                          source:
                            `${current?.source}\n${sheet?.sheet} Rev ${rev?.n} p${page}: ${note}`.slice(
                              0,
                              1000
                            ),
                        });
                    }}
                  >
                    Use run (infer risers only if blank): {note}
                  </button>
                ))}
                {evidence.runs.some(note => !runFromNote(note)) && (
                  <p className="text-xs text-amber-700">
                    Some tread equations could not be validated. Check the
                    drawing before entering those values manually.
                  </p>
                )}
                {evidence.rises.map((note, i) => {
                  const value = riseFromNote(note);
                  return (
                    <div key={i} className="rounded border p-2 text-xs">
                      <span>{note}</span>
                      <div className="mt-1 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={
                            !current ||
                            !api.canEdit ||
                            !value ||
                            current.bottom == null
                          }
                          onClick={() => {
                            if (value && current?.bottom != null)
                              patch({
                                top: current.bottom + value.rise,
                                risers: value.risers,
                                measuredRise: value.rise,
                                measuredRisers: value.risers,
                                source: noteSource(note),
                              });
                          }}
                        >
                          Use rise above bottom
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={
                            !current ||
                            !api.canEdit ||
                            !value ||
                            current.top == null
                          }
                          onClick={() => {
                            if (value && current?.top != null)
                              patch({
                                bottom: current.top - value.rise,
                                risers: value.risers,
                                measuredRise: value.rise,
                                measuredRisers: value.risers,
                                source: noteSource(note),
                              });
                          }}
                        >
                          Use rise below top
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>
          )}
        </section>
        <section className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap gap-1">
            {flights.map(f => (
              <button
                key={f.id}
                aria-pressed={selected === f.id}
                className={`rounded border px-2 py-1 text-xs ${selected === f.id ? "bg-primary text-primary-foreground" : ""}`}
                onClick={() => {
                  setSelected(f.id);
                  setTrace([]);
                }}
              >
                {f.name} {f.confirmed ? "✓" : "· draft"}
              </button>
            ))}
          </div>
          {!current ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              No flights yet. Press Add flight, then follow the three numbered
              steps.
            </p>
          ) : (
            <>
              <StairFlightForm
                flight={current}
                patch={patch}
                canEdit={api.canEdit}
                sheets={api.sheets.map(s => ({
                  id: s.id,
                  sheet: s.sheet,
                  title: s.title,
                }))}
                openSheet={id => openSheet(id)}
              />
              {errors
                .filter(e => !/^Set |^Top elevation/.test(e))
                .map(e => (
                  <p
                    key={e}
                    role="alert"
                    className="rounded border border-red-500 p-2 text-xs text-red-700"
                  >
                    Cannot draw this flight: {e}.
                  </p>
                ))}
              {!!warnings.length && (
                <div
                  role="alert"
                  className="rounded border border-amber-500 p-2 text-xs"
                >
                  {warnings.map(w => (
                    <p key={w}>{w}</p>
                  ))}
                  <p>
                    Resolve these conflicts before marking the flight checked.
                  </p>
                </div>
              )}
              {(current.measuredRise != null ||
                current.measuredTread != null) && (
                <div className="text-xs">
                  Selected evidence:{" "}
                  {current.measuredRise != null &&
                    `rise ${current.measuredRise.toFixed(5)} ft; `}
                  {current.measuredRisers != null &&
                    `${current.measuredRisers} risers; `}
                  {current.measuredTread != null &&
                    `tread ${current.measuredTread.toFixed(3)} in.`}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!api.canEdit}
                    onClick={() =>
                      patch({
                        measuredRise: null,
                        measuredTread: null,
                        measuredRisers: null,
                        source: noteSource(
                          "Cleared selected dimension checks; recheck against drawing"
                        ),
                      })
                    }
                  >
                    Clear selected evidence checks
                  </Button>
                </div>
              )}
              <label className="block text-xs">
                Drawing references and notes
                <textarea
                  className="mt-1 min-h-16 w-full rounded border bg-background p-2"
                  maxLength={1000}
                  value={current.source}
                  disabled={!api.canEdit}
                  onChange={e => patch({ source: e.target.value })}
                />
              </label>
              {isStale && (
                <p role="alert" className="text-xs text-amber-700">
                  A newer source revision exists. Recheck this flight against
                  the current drawing.
                </p>
              )}
              <label className="flex gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={
                    !api.canEdit ||
                    !!errors.length ||
                    !!warnings.length ||
                    !!isStale
                  }
                  checked={current.confirmed && !warnings.length && !isStale}
                  onChange={e => patch({ confirmed: e.target.checked })}
                />
                4. Checked: the picture and the numbers match the drawings
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !api.canEdit || !!errors.length || flights.length >= 60
                  }
                  onClick={() => {
                    const f = {
                      ...current,
                      id: crypto.randomUUID(),
                      name: current.name + " continuation",
                      confirmed: false,
                    };
                    const a = (current.heading * Math.PI) / 180;
                    f.x =
                      current.x +
                      Math.cos(a) * (current.run! + current.landingDepth);
                    f.y =
                      current.y +
                      Math.sin(a) * (current.run! + current.landingDepth);
                    f.bottom = current.top;
                    f.top = null;
                    f.run = null;
                    f.risers = null;
                    f.measuredRise = null;
                    f.measuredTread = null;
                    f.measuredRisers = null;
                    f.landingDepth = 0;
                    f.landingWidth = 0;
                    f.landingOffset = 0;
                    f.source =
                      current.source + " · continuation; verify position";
                    setFlights([...flights, f]);
                    setSelected(f.id);
                    setDirty(true);
                  }}
                >
                  Continue from top
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!api.canEdit}
                  onClick={() => {
                    setFlights(flights.filter(f => f.id !== selected));
                    setSelected("");
                    setDirty(true);
                  }}
                >
                  Remove flight from draft
                </Button>
              </div>
              <details>
                <summary className="cursor-pointer text-sm">
                  Create a switchback return flight
                </summary>
                <p className="my-2 text-xs">
                  Places the next flight beside this one at the near edge of the
                  top landing, heading back 180°. Width and stringer sizes are
                  retained; run, risers and top elevation must be read from its
                  drawing. Verify that the existing landing spans both flights.
                </p>
                <label className="text-xs">
                  Clear gap between outside stringer faces (ft)
                  <Input
                    type="number"
                    min={0}
                    max={30}
                    step="any"
                    value={returnGap}
                    onChange={e => setReturnGap(Number(e.target.value))}
                  />
                </label>
                <div className="mt-2 flex gap-2">
                  {([-1, 1] as const).map(side => (
                    <Button
                      key={side}
                      size="sm"
                      variant="outline"
                      disabled={
                        !api.canEdit ||
                        !!errors.length ||
                        current.landingDepth <= 0 ||
                        flights.length >= 60 ||
                        !Number.isFinite(returnGap) ||
                        returnGap < 0 ||
                        returnGap > 30
                      }
                      onClick={() => {
                        const next = returnFlight(current, side, returnGap);
                        if (next) appendFlight(next);
                      }}
                    >
                      Return to {side === 1 ? "left" : "right"} uphill
                    </Button>
                  ))}
                </div>
              </details>
            </>
          )}
        </section>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <b className="mr-auto text-sm">
            3D stair preview ·{" "}
            {flights.filter(f => !flightErrors(f).length).length} complete
            flights
          </b>
          <select
            aria-label="Visible stair flights"
            className="rounded border bg-background p-2 text-xs"
            value={visible}
            onChange={e => setVisible(e.target.value as "all" | "selected")}
          >
            <option value="all">All flights</option>
            <option value="selected">Selected flight only</option>
          </select>
          <select
            aria-label="Stair appearance"
            className="rounded border bg-background p-2 text-xs"
            value={color}
            onChange={e => setColor(e.target.value as typeof color)}
          >
            <option value="steel">Realistic materials</option>
            <option value="sequence">Components</option>
            <option value="review">Review status</option>
          </select>
          {(["fit", "top", "front", "side", "3d"] as const).map(v => (
            <Button
              key={v}
              variant="outline"
              size="sm"
              onClick={() => setCam({ v, n: Date.now() })}
            >
              {v === "3d"
                ? "Perspective"
                : v === "top"
                  ? "Top"
                  : v === "front"
                    ? "Front"
                    : v === "side"
                      ? "Side"
                      : "Fit"}
            </Button>
          ))}
          <FullscreenButton active={fs.active} onToggle={fs.toggle} />
        </div>
        <div
          ref={fsRef}
          data-fs-bare
          className="relative h-[clamp(320px,calc(100vh-260px),1600px)] overflow-hidden rounded-xl border"
        >
          <FullscreenViewerBar
            active={fs.active}
            onExit={fs.exit}
            views={(["fit", "top", "front", "side", "3d"] as const).map(v => ({
              label:
                v === "3d" ? "Perspective" : v[0].toUpperCase() + v.slice(1),
              onClick: () => setCam({ v, n: Date.now() }),
            }))}
          />
          {!model.pieces.length ? (
            <div className="grid h-full place-items-center text-sm text-muted-foreground">
              Complete a flight’s dimensions to preview it.
            </div>
          ) : noGL ? (
            <PlanView model={model} sel={picked} onPick={setPicked} />
          ) : (
            <View3D
              model={model}
              sel={picked}
              view={cam}
              colorBy={color}
              onPick={setPicked}
              onNoGL={() => setNoGL(true)}
              label="Stair reconstruction preview"
            />
          )}
        </div>
        {picked && (
          <p className="text-xs">
            {model.pieces.find(p => p.key === picked)?.mark}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Drag to orbit · Right-drag to pan · Scroll to zoom · Double-click to
        focus.{" "}
        {dirty
          ? "Unsaved edits: held in this browser tab; save to keep them after closing the browser."
          : "Saved stair assemblies are restored when you return."}
      </p>
    </div>
  );
}
