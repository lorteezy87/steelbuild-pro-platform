import { confirmAction } from "@/components/ks/confirmAction";
import {
  FullscreenButton,
  FullscreenViewerBar,
} from "@/components/ks/FullscreenButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  flightErrors,
  elevationFromNote,
  runFromNote,
  riseFromNote,
  returnFlight,
} from "@shared/stairs";
import type { ModelApi } from "./data";
import { StairFlightForm } from "./StairFlightForm";
import { View3D, PlanView } from "./View3D";
import { useStairWorkbench } from "./useStairWorkbench";

export function StairWorkbench({
  api,
  openSheet,
}: {
  api: ModelApi;
  openSheet: (id: number, opts?: { rev?: number }) => void;
}) {
  const wb = useStairWorkbench({ api });
  const { current } = wb;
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
            disabled={!api.canEdit || wb.flights.length >= 60}
            onClick={wb.add}
          >
            Add flight
          </Button>
          {wb.dirty && (
            <Button
              variant="outline"
              disabled={wb.saving}
              onClick={async () => {
                if (
                  await confirmAction({
                    title: "Discard the stair draft?",
                    body: "The changes on this device are lost and the saved stair model is loaded.",
                    confirmLabel: "Discard draft",
                  })
                ) {
                  wb.setFlights(structuredClone(api.cfg.stairs ?? []));
                  wb.setVersion(api.job.data?.settings.version ?? 0);
                  wb.setSelected(api.cfg.stairs?.[0]?.id ?? "");
                  wb.setDirty(false);
                }
              }}
            >
              Reload saved
            </Button>
          )}
          <Button
            disabled={!api.canEdit || !wb.dirty || wb.saving}
            onClick={() => void wb.save()}
          >
            {wb.saving ? "Saving…" : wb.dirty ? "Save stair model" : "Saved"}
          </Button>
        </div>
      </div>
      <details
        className="rounded border bg-muted/40 p-3 text-xs"
        open={wb.flights.length === 0}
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
                value={wb.sheetId}
                onChange={e => {
                  wb.setSheetId(Number(e.target.value));
                  wb.setPage(1);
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
                max={wb.pages}
                value={wb.page}
                onChange={e =>
                  wb.setPage(
                    Math.max(1, Math.min(wb.pages, Number(e.target.value) || 1))
                  )
                }
              />
            </label>
          </div>
          {wb.reading && <p role="status">Reading drawing locally…</p>}
          {wb.error && (
            <p role="alert" className="text-sm text-red-600">
              {wb.error}
            </p>
          )}
          {wb.image && (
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
                    value={wb.traceMode}
                    onChange={e => {
                      wb.setTraceMode(e.target.value as typeof wb.traceMode);
                      wb.setTrace([]);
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
                      value={wb.calibration[key]}
                      onChange={e =>
                        wb.setCalibration({
                          ...wb.calibration,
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
                  if (wb.traceMode === "reference") {
                    wb.setReference(
                      wb.reference.length === 1 ? [wb.reference[0], pt] : [pt]
                    );
                    wb.setTrace([]);
                    return;
                  }
                  const next = wb.trace.length === 1 ? [wb.trace[0], pt] : [pt];
                  wb.setTrace(next);
                }}
              >
                <img
                  src={wb.image}
                  alt={`${wb.sheet?.sheet} page ${wb.page}; click two points to trace uphill direction`}
                  className="w-full cursor-crosshair"
                />
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  {wb.reference.length === 2 && (
                    <line
                      x1={wb.reference[0][0] * 100}
                      y1={wb.reference[0][1] * 100}
                      x2={wb.reference[1][0] * 100}
                      y2={wb.reference[1][1] * 100}
                      stroke="#2563eb"
                      strokeWidth="0.4"
                    />
                  )}
                  {wb.reference.map((p, i) => (
                    <circle
                      key={`ref${i}`}
                      cx={p[0] * 100}
                      cy={p[1] * 100}
                      r="0.8"
                      fill="#2563eb"
                    />
                  ))}
                  {wb.trace.length === 2 && (
                    <line
                      x1={wb.trace[0][0] * 100}
                      y1={wb.trace[0][1] * 100}
                      x2={wb.trace[1][0] * 100}
                      y2={wb.trace[1][1] * 100}
                      stroke="#ea580c"
                      strokeWidth="0.4"
                    />
                  )}
                  {wb.trace.map((p, i) => (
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
                Blue: reference dimension ({wb.reference.length}/2 points).
                Orange/green: flight ({wb.trace.length}/2 points).{" "}
                {wb.measured &&
                  `Measured run ${wb.measured.run.toFixed(3)} ft; start (${wb.measured.x.toFixed(3)}, ${wb.measured.y.toFixed(3)}); heading ${wb.measured.heading.toFixed(2)}°.`}
              </p>
              {wb.measured &&
                current?.run != null &&
                Math.abs(wb.measured.run - current.run) * 12 > 0.5 && (
                  <p role="status" className="text-xs text-amber-700">
                    Traced run differs from the entered run by{" "}
                    {(Math.abs(wb.measured.run - current.run) * 12).toFixed(2)}{" "}
                    inches. Check endpoints and scale; prefer the printed
                    dimension.
                  </p>
                )}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || !api.canEdit || !wb.measured}
                  onClick={() => {
                    if (wb.measured)
                      wb.patch({
                        x: wb.measured.x,
                        y: wb.measured.y,
                        heading: wb.measured.heading,
                        sheetId: wb.sheetId,
                        rev: wb.rev?.n ?? null,
                        page: wb.page,
                        source: wb.noteSource(
                          `calibrated position; ${wb.calibration.length} ft reference; printed run retained`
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
                    !wb.measured ||
                    wb.measured.run < 0.5 ||
                    wb.measured.run > 100
                  }
                  onClick={() => {
                    if (wb.measured)
                      wb.patch({
                        ...wb.measured,
                        sheetId: wb.sheetId,
                        rev: wb.rev?.n ?? null,
                        page: wb.page,
                        source: wb.noteSource(
                          `calibrated trace; ${wb.calibration.length} ft reference; run ${wb.measured.run.toFixed(4)} ft (verify)`
                        ),
                      });
                  }}
                >
                  Use position + measured run
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || !api.canEdit || wb.trace.length !== 2}
                  onClick={() => {
                    const a = wb.point(wb.trace[0]),
                      b = wb.point(wb.trace[1]);
                    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) return;
                    wb.patch({
                      heading:
                        (Math.atan2(a[1] - b[1], b[0] - a[0]) * 180) / Math.PI,
                      source: wb.noteSource(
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
                onClick={() => openSheet(wb.sheetId, { rev: wb.rev?.n })}
              >
                Open full drawing
              </Button>
            </>
          )}
          {wb.evidence && (
            <details open>
              <summary className="cursor-pointer text-sm font-medium">
                Drawing evidence · {wb.sheet?.sheet}
              </summary>
              <p className="my-2 text-xs">
                Click a note to attach it to the selected flight’s source
                record. Check its view and meaning before entering dimensions.
              </p>
              {!wb.evidence.hasText && (
                <p className="text-xs">
                  Scanned page: trace visually and enter printed dimensions.
                  Automatic structural recognition is unavailable for scans.
                </p>
              )}
              {wb.evidence.hold && (
                <p className="text-xs text-amber-700">
                  This sheet contains an ON HOLD note. Check the affected scope.
                </p>
              )}
              <div className="max-h-52 overflow-auto space-y-2">
                {[
                  ["Elevation notes", wb.evidence.elevations],
                  ["Tread/run notes", wb.evidence.runs],
                  ["Total-rise notes", wb.evidence.rises],
                  ["Riser counts", wb.evidence.risers.map(n => `${n} risers`)],
                ].map(([label, notes]) => (
                  <div key={String(label)}>
                    <b className="text-xs">{label}</b>
                    <div className="flex flex-wrap gap-1">
                      {(notes as string[]).map((note, i) => (
                        <button
                          key={i}
                          disabled={!current || !api.canEdit}
                          className="rounded border px-2 py-1 text-xs text-left hover:bg-muted disabled:opacity-50"
                          onClick={() => wb.chooseNote(note)}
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
                {wb.evidence.elevations.map((note, i) => (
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
                            wb.patch({
                              [key]: value,
                              source:
                                `${current?.source}\n${wb.sheet?.sheet} Rev ${wb.rev?.n} p${wb.page}: ${key} ${note}`.slice(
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
                {wb.evidence.runs.map((note, i) => (
                  <button
                    key={i}
                    disabled={!current || !api.canEdit || !runFromNote(note)}
                    className="block rounded border px-2 py-1 text-left text-xs"
                    onClick={() => {
                      const value = runFromNote(note);
                      if (value)
                        wb.patch({
                          run: value.run,
                          risers: current?.risers ?? value.risers,
                          measuredTread: (value.run * 12) / (value.risers - 1),
                          source:
                            `${current?.source}\n${wb.sheet?.sheet} Rev ${wb.rev?.n} p${wb.page}: ${note}`.slice(
                              0,
                              1000
                            ),
                        });
                    }}
                  >
                    Use run (infer risers only if blank): {note}
                  </button>
                ))}
                {wb.evidence.runs.some(note => !runFromNote(note)) && (
                  <p className="text-xs text-amber-700">
                    Some tread equations could not be validated. Check the
                    drawing before entering those values manually.
                  </p>
                )}
                {wb.evidence.rises.map((note, i) => {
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
                              wb.patch({
                                top: current.bottom + value.rise,
                                risers: value.risers,
                                measuredRise: value.rise,
                                measuredRisers: value.risers,
                                source: wb.noteSource(note),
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
                              wb.patch({
                                bottom: current.top - value.rise,
                                risers: value.risers,
                                measuredRise: value.rise,
                                measuredRisers: value.risers,
                                source: wb.noteSource(note),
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
            {wb.flights.map(f => (
              <button
                key={f.id}
                aria-pressed={wb.selected === f.id}
                className={`rounded border px-2 py-1 text-xs ${wb.selected === f.id ? "bg-primary text-primary-foreground" : ""}`}
                onClick={() => {
                  wb.setSelected(f.id);
                  wb.setTrace([]);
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
                patch={wb.patch}
                canEdit={api.canEdit}
                sheets={api.sheets.map(s => ({
                  id: s.id,
                  sheet: s.sheet,
                  title: s.title,
                }))}
                openSheet={id => openSheet(id)}
              />
              {wb.errors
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
              {!!wb.warnings.length && (
                <div
                  role="alert"
                  className="rounded border border-amber-500 p-2 text-xs"
                >
                  {wb.warnings.map(w => (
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
                      wb.patch({
                        measuredRise: null,
                        measuredTread: null,
                        measuredRisers: null,
                        source: wb.noteSource(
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
                  onChange={e => wb.patch({ source: e.target.value })}
                />
              </label>
              {wb.isStale && (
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
                    !!wb.errors.length ||
                    !!wb.warnings.length ||
                    !!wb.isStale
                  }
                  checked={
                    current.confirmed && !wb.warnings.length && !wb.isStale
                  }
                  onChange={e => wb.patch({ confirmed: e.target.checked })}
                />
                4. Checked: the picture and the numbers match the drawings
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !api.canEdit ||
                    !!wb.errors.length ||
                    wb.flights.length >= 60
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
                    wb.setFlights([...wb.flights, f]);
                    wb.setSelected(f.id);
                    wb.setDirty(true);
                  }}
                >
                  Continue from top
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!api.canEdit}
                  onClick={() => {
                    wb.setFlights(wb.flights.filter(f => f.id !== wb.selected));
                    wb.setSelected("");
                    wb.setDirty(true);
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
                    value={wb.returnGap}
                    onChange={e => wb.setReturnGap(Number(e.target.value))}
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
                        !!wb.errors.length ||
                        current.landingDepth <= 0 ||
                        wb.flights.length >= 60 ||
                        !Number.isFinite(wb.returnGap) ||
                        wb.returnGap < 0 ||
                        wb.returnGap > 30
                      }
                      onClick={() => {
                        const next = returnFlight(current, side, wb.returnGap);
                        if (next) wb.appendFlight(next);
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
            {wb.flights.filter(f => !flightErrors(f).length).length} complete
            flights
          </b>
          <select
            aria-label="Visible stair flights"
            className="rounded border bg-background p-2 text-xs"
            value={wb.visible}
            onChange={e => wb.setVisible(e.target.value as "all" | "selected")}
          >
            <option value="all">All flights</option>
            <option value="selected">Selected flight only</option>
          </select>
          <select
            aria-label="Stair appearance"
            className="rounded border bg-background p-2 text-xs"
            value={wb.color}
            onChange={e => wb.setColor(e.target.value as typeof wb.color)}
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
              onClick={() => wb.setCam({ v, n: Date.now() })}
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
          <FullscreenButton active={wb.fs.active} onToggle={wb.fs.toggle} />
        </div>
        <div
          ref={wb.fsRef}
          data-fs-bare
          className="relative h-[clamp(320px,calc(100vh-260px),1600px)] overflow-hidden rounded-xl border"
        >
          <FullscreenViewerBar
            active={wb.fs.active}
            onExit={wb.fs.exit}
            views={(["fit", "top", "front", "side", "3d"] as const).map(v => ({
              label:
                v === "3d" ? "Perspective" : v[0].toUpperCase() + v.slice(1),
              onClick: () => wb.setCam({ v, n: Date.now() }),
            }))}
          />
          {!wb.model.pieces.length ? (
            <div className="grid h-full place-items-center text-sm text-muted-foreground">
              Complete a flight’s dimensions to preview it.
            </div>
          ) : wb.noGL ? (
            <PlanView model={wb.model} sel={wb.picked} onPick={wb.setPicked} />
          ) : (
            <View3D
              model={wb.model}
              sel={wb.picked}
              view={wb.cam}
              colorBy={wb.color}
              onPick={wb.setPicked}
              onNoGL={() => wb.setNoGL(true)}
              label="Stair reconstruction preview"
            />
          )}
        </div>
        {wb.picked && (
          <p className="text-xs">
            {wb.model.pieces.find(p => p.key === wb.picked)?.mark}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Drag to orbit · Right-drag to pan · Scroll to zoom · Double-click to
        focus.{" "}
        {wb.dirty
          ? "Unsaved edits: held in this browser tab; save to keep them after closing the browser."
          : "Saved stair assemblies are restored when you return."}
      </p>
    </div>
  );
}
