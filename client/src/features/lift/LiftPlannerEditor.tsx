import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ks/Layout";
import { FullscreenButton } from "@/components/ks/FullscreenButton";
import { useFullscreen } from "@/hooks/useFullscreen";
import { usePrefs } from "@/lib/prefs";
import type { LiftModelPiece } from "./modelPieces";
import {
  peekLiftLoad,
  clearLiftLoad,
  subscribeLiftLoad,
} from "@/features/tools/handoff";
import type { LiftPlanData } from "@shared/lift";
import { evaluatePlan, segmentSegmentDistance } from "@shared/liftMath";
import { fmtLength, fmtNum, fmtPct, fmtTons } from "@/lib/format";
import { LiftModelLoader, liftFromPieces } from "./model";
import { OverlaysMenu } from "./OverlaysMenu";
import { liftReadout } from "./readout";
import {
  DemoBanner,
  Disclaimer,
  LiftStatus,
  LiftSummary,
  SelectField,
} from "./ui";
import { PlanView } from "./PlanView";
import { ElevationView } from "./ElevationView";
import { Inspector } from "./Inspector";
export default function LiftPlannerEditor({
  value,
  onChange,
  readOnly = false,
  jobId,
}: {
  value: LiftPlanData;
  onChange: (p: LiftPlanData) => void;
  readOnly?: boolean;
  jobId?: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(container);
  const { prefs } = usePrefs();
  const [wideLayout, setWideLayout] = useState<"plan" | "elevation" | "split">(
    "split"
  );
  const [phoneLayout, setPhoneLayout] = useState<
    "plan" | "elevation" | "split"
  >("plan");
  const [phonePortrait, setPhonePortrait] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(
      "(max-width: 639px) and (orientation: portrait)"
    );
    const sync = () => setPhonePortrait(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  // Keep both views mounted, and remember explicit Split choices on phones too.
  const layout = fs.active && phonePortrait ? phoneLayout : wideLayout;
  const setLayout = fs.active && phonePortrait ? setPhoneLayout : setWideLayout;
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const inspectorId = useId();
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const inspectorClose = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (fs.active && inspectorOpen) inspectorClose.current?.focus();
  }, [fs.active, inspectorOpen]);
  const closeInspector = () => {
    setInspectorOpen(false);
    inspectorToggle.current?.focus();
  };
  const [selected, setSelected] = useState(value.lifts[0]?.id),
    [t, setT] = useState(0),
    [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState(1),
    [snap, setSnap] = useState(true),
    [model, setModel] = useState<LiftModelPiece[]>([]),
    [, setHandoff] = useState(() => peekLiftLoad());
  // Storage is the source of truth, including when navigation retains this editor.
  // Subscription state triggers a render; also refresh the snapshot on ordinary renders.
  const handoff = peekLiftLoad();
  useEffect(() => {
    const refresh = () => setHandoff(peekLiftLoad());
    const unsubscribe = subscribeLiftLoad(refresh);
    refresh(); // Catch a handoff sent between the initial render and subscription.
    return unsubscribe;
  }, []);
  const l = value.lifts.find(q => q.id === selected) ?? value.lifts[0],
    result = useMemo(() => evaluatePlan(value), [value]);
  const { pose, capacity, total, pct, status } = liftReadout(
    value,
    l,
    t,
    result
  );
  useEffect(() => {
    if (!playing) return;
    let frame = 0,
      previous = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - previous) / 1000);
      previous = now;
      setT(v => {
        const next = Math.min(1, v + (dt * speed) / 16);
        if (next >= 1) setPlaying(false);
        return next;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed]);
  useEffect(() => {
    setPlaying(false);
    setT(0);
  }, [l?.id]);
  const update = useCallback(
    (p: LiftPlanData) => {
      if (!readOnly) onChange(p);
    },
    [onChange, readOnly]
  );
  const liveMin = pose?.tip
    ? value.obstacles
        .filter(o => o.kind === "powerline")
        .reduce((n, o) => {
          if (o.kind !== "powerline") return n;
          const a = { ...o.a, z: o.height },
            b = { ...o.b, z: o.height };
          return Math.min(
            n,
            segmentSegmentDistance(pose.foot, pose.tip!, a, b),
            segmentSegmentDistance(pose.tip!, pose.hook, a, b),
            segmentSegmentDistance(
              pose.hook,
              { ...pose.hook, z: pose.loadBottomZ },
              a,
              b
            )
          );
        }, Infinity)
    : Infinity;
  const toggle = (p: LiftModelPiece) => {
    if (!l || readOnly) return;
    const keys = l.pieces.some(q => q.key === p.key)
      ? l.pieces.filter(q => q.key !== p.key).map(q => q.key)
      : [...l.pieces.map(q => q.key), p.key];
    if (keys.length > 200) return;
    const assembly = liftFromPieces(value, model, keys, l.name, l.pieces);
    update({
      ...value,
      lifts: value.lifts.map(q =>
        q.id === l.id
          ? {
              ...l,
              pieces: assembly.pieces,
              loadLb: assembly.loadLb,
              loadSource: "model",
              set: assembly.set,
              setElevation: assembly.setElevation,
              loadHeight: assembly.loadHeight,
            }
          : q
      ),
    });
  };
  return (
    <div
      ref={container}
      data-fs-flex
      className={`ks-touch min-w-0 [&_button]:min-h-[48px] [&_select]:min-h-[48px] [&_input[type=range]]:min-h-[48px] text-[var(--ks-ink)] ${fs.active ? "ks-fs !gap-2 !overflow-hidden p-2 sm:p-3" : "space-y-4"}`}
    >
      <div className={fs.active ? "hidden" : ""}>
        <DemoBanner plan={value} />
      </div>
      {readOnly && (
        <p
          className={`${fs.active ? "hidden" : ""} border border-[var(--ks-rule)] bg-[var(--ks-surface)] p-3 text-sm`}
        >
          Read-only plan. Simulation and lift selection remain available.
        </p>
      )}
      {handoff && (
        <div
          className={`${fs.active ? "hidden" : "flex"} flex-wrap items-end gap-3 border border-[var(--ks-accent)] bg-[var(--ks-accent-soft)] p-3`}
        >
          <p className="flex-1 text-sm">
            Apply {fmtNum(handoff.lb)} lb from the weight calculator (
            {handoff.label}) to:
          </p>
          <SelectField
            label="Target lift"
            value={l?.id ?? ""}
            onChange={setSelected}
          >
            {value.lifts.map(q => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </SelectField>
          <Button
            className="min-h-12"
            disabled={readOnly || !l}
            onClick={() => {
              if (l)
                update({
                  ...value,
                  lifts: value.lifts.map(q =>
                    q.id === l.id
                      ? {
                          ...q,
                          loadLb: handoff.lb,
                          loadSource: "weight_calc",
                          pieces: [],
                        }
                      : q
                  ),
                });
              clearLiftLoad();
              setHandoff(null);
            }}
          >
            Apply
          </Button>
          <Button
            className="min-h-12"
            variant="outline"
            onClick={() => {
              clearLiftLoad();
              setHandoff(null);
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-end gap-2">
        <div className="min-w-28 flex-1 sm:max-w-64">
          <SelectField
            label="Simulate lift"
            value={l?.id ?? ""}
            onChange={setSelected}
          >
            {value.lifts.map(q => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </SelectField>
        </div>
        <label
          className={`${fs.active ? "hidden sm:flex" : "flex"} min-h-12 items-center gap-2 text-sm`}
        >
          <input
            type="checkbox"
            checked={snap}
            onChange={e => setSnap(e.target.checked)}
          />
          Snap to 1 ft
        </label>
        <div role="group" aria-label="View layout" className="flex gap-1">
          {(["plan", "elevation", "split"] as const).map(mode => (
            <Button
              key={mode}
              type="button"
              className="min-h-12 px-3"
              variant={layout === mode ? "secondary" : "outline"}
              aria-pressed={layout === mode}
              onClick={() => {
                setLayout(mode);
                requestAnimationFrame(() =>
                  window.dispatchEvent(new Event("resize"))
                );
              }}
            >
              {mode === "plan"
                ? "Plan"
                : mode === "elevation"
                  ? "Elevation"
                  : "Split"}
            </Button>
          ))}
        </div>
        <OverlaysMenu />
        {fs.active && (
          <Button
            ref={inspectorToggle}
            type="button"
            className="min-h-12"
            variant="outline"
            aria-pressed={inspectorOpen}
            aria-expanded={inspectorOpen}
            aria-controls={inspectorId}
            onClick={() => setInspectorOpen(p => !p)}
          >
            Inspector
          </Button>
        )}
        <FullscreenButton
          active={fs.active}
          onToggle={fs.toggle}
          className="min-h-12 min-w-12"
        />
        <span className={fs.active ? "hidden lg:inline-flex" : "inline-flex"}>
          <LiftStatus level={result.level} />
        </span>
      </div>
      {jobId && <LiftModelLoader jobId={jobId} onData={setModel} />}
      <div
        className={
          fs.active
            ? "relative flex min-h-0 flex-1"
            : "grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(330px,1fr)]"
        }
      >
        <div
          className={
            fs.active
              ? "flex min-h-0 min-w-0 flex-1 flex-col"
              : "min-w-0 space-y-4"
          }
        >
          <div
            className={
              fs.active
                ? `grid min-h-0 flex-1 gap-2 ${layout === "split" ? "grid-rows-2 sm:grid-cols-2 sm:grid-rows-1" : "grid-cols-1"}`
                : "space-y-4"
            }
          >
            <Panel
              title="Plan · north up"
              className={`${layout === "elevation" ? "hidden" : ""} ${fs.active ? "min-h-0 overflow-hidden" : ""}`}
            >
              <PlanView
                plan={value}
                lift={l}
                t={t}
                onChange={update}
                onSelectLift={setSelected}
                readOnly={readOnly}
                snap={snap}
                model={model}
                onTogglePiece={toggle}
                overlays={prefs.liftOverlays}
                fullHeight={fs.active}
              />
            </Panel>
            <Panel
              title="Elevation · crane to hook"
              className={`${layout === "plan" ? "hidden" : ""} ${fs.active ? "min-h-0 overflow-hidden" : ""}`}
            >
              <ElevationView
                plan={value}
                lift={l}
                t={t}
                overlays={prefs.liftOverlays}
                fullHeight={fs.active}
              />
            </Panel>
          </div>
          <Panel
            title={fs.active ? "Live lift · simulation" : "Simulation"}
            actions={
              <LiftStatus
                level={status}
                label={
                  status === "fail"
                    ? "Fail · do not lift"
                    : status === "pass"
                      ? "Pass · checks"
                      : status === "warn"
                        ? "Review required"
                        : "Information needed"
                }
              />
            }
            className={
              fs.active
                ? "absolute bottom-3 left-3 z-10 max-h-[42%] w-[calc(100%-24px)] max-w-xl overflow-y-auto shadow-lg"
                : ""
            }
            bodyClassName={fs.active ? "space-y-2 p-3" : "space-y-4 p-4"}
          >
            <div className="flex flex-wrap items-center gap-3">
              <Button
                className="min-h-12 min-w-24"
                disabled={!l}
                aria-pressed={playing}
                aria-label={
                  playing ? "Pause lift simulation" : "Play lift simulation"
                }
                onClick={() => {
                  if (t >= 1) setT(0);
                  setPlaying(p => !p);
                }}
              >
                {playing ? "Pause" : "Play"}
              </Button>
              <label className="min-w-28 flex-1 text-xs text-[var(--ks-muted)]">
                Lift progress {fmtPct(t * 100)} · {pose?.phase ?? "—"}
                <input
                  aria-label="Lift simulation progress"
                  className="min-h-12 w-full"
                  type="range"
                  min={0}
                  max={100}
                  step={0.1}
                  value={t * 100}
                  onChange={e => {
                    setPlaying(false);
                    setT(Number(e.target.value) / 100);
                  }}
                />
              </label>
              <SelectField
                label="Speed"
                value={String(speed)}
                onChange={v => setSpeed(Number(v))}
              >
                {[0.25, 0.5, 1, 2, 4].map(v => (
                  <option key={v} value={v}>
                    {v}×
                  </option>
                ))}
              </SelectField>
            </div>
            <div
              className={`grid ${fs.active ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-3"} gap-x-4 gap-y-3`}
              aria-label="Live lift readout"
            >
              {[
                ["Radius", fmtLength(pose?.radius)],
                ["Boom angle", `${fmtNum(pose?.boomAngle, 1)}°`],
                [
                  "Gross chart capacity",
                  capacity?.grossLb
                    ? fmtTons(capacity.grossLb / 2000)
                    : "Not rated",
                ],
                ["Gross load · incl. deductions", fmtTons(total / 2000)],
                ["% of gross chart", fmtPct(pct, 1)],
                [
                  "Hook height / max",
                  `${fmtLength(pose?.requiredHook)} / ${fmtLength(pose?.hookMax)}`,
                ],
                ["Load bottom elevation", fmtLength(pose?.loadBottomZ)],
                [
                  "Min power-line clearance now",
                  Number.isFinite(liveMin)
                    ? fmtLength(liveMin)
                    : "No evaluated line",
                ],
                [
                  "Min clearance along path",
                  fmtLength(
                    result.lifts.find(r => r.liftId === l?.id)
                      ?.minPowerLineClearance
                  ),
                ],
              ].map(([label, val], index) => (
                <div
                  key={label}
                  className={fs.active && index > 4 ? "hidden" : ""}
                >
                  <div className="text-[10px] uppercase tracking-wide text-[var(--ks-muted)]">
                    {label}
                  </div>
                  <div className="num mt-1 text-sm font-semibold">{val}</div>
                </div>
              ))}
            </div>
            <div className={fs.active ? "hidden" : ""}>
              <div className="flex justify-between text-xs">
                <span>% chart · critical at {value.criticalPct}%</span>
                <span>100% = gross rating</span>
              </div>
              <div
                role="meter"
                aria-label="Percent of crane chart capacity"
                aria-valuemin={0}
                aria-valuemax={120}
                aria-valuenow={pct ?? undefined}
                aria-valuetext={pct == null ? "Not rated" : fmtPct(pct, 1)}
                className="relative mt-2 h-5 bg-[var(--ks-gray-soft)]"
              >
                <div
                  className="h-full"
                  style={{
                    width: `${Math.min(100, Math.max(0, ((pct ?? 0) / 120) * 100))}%`,
                    background:
                      pct == null || pct > 100
                        ? "var(--ks-red)"
                        : pct >= value.criticalPct
                          ? "var(--ks-amber)"
                          : "var(--ks-green)",
                  }}
                />
                <span
                  className="absolute top-0 h-full border-l-2 border-[var(--ks-amber)]"
                  style={{ left: `${(value.criticalPct / 120) * 100}%` }}
                />
                <span
                  className="absolute top-0 h-full border-l-2 border-[var(--ks-red)]"
                  style={{ left: `${(100 / 120) * 100}%` }}
                />
              </div>
              {pct == null && (
                <p className="mt-1 text-xs text-[var(--ks-red)]">
                  Not rated — do not lift.
                </p>
              )}
            </div>
          </Panel>
        </div>
        <div
          id={inspectorId}
          role="region"
          aria-label="Planner inspector"
          className={
            fs.active
              ? `${inspectorOpen ? "flex" : "hidden"} absolute inset-y-0 right-0 z-20 w-[min(420px,92vw)] min-w-0 shadow-xl`
              : "min-w-0"
          }
          onKeyDown={e => {
            if (fs.active && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeInspector();
            }
          }}
        >
          <Panel
            title="Planner inspector"
            className={fs.active ? "min-h-0 w-full bg-[var(--ks-paper)]" : ""}
            actions={
              fs.active ? (
                <Button
                  ref={inspectorClose}
                  type="button"
                  variant="outline"
                  className="min-h-12"
                  onClick={closeInspector}
                >
                  Close inspector
                </Button>
              ) : undefined
            }
            bodyClassName={
              fs.active
                ? "overflow-y-auto overscroll-contain"
                : "xl:max-h-[1450px] xl:overflow-y-auto"
            }
          >
            <Inspector
              plan={value}
              selected={l?.id}
              onSelect={setSelected}
              onChange={update}
              readOnly={readOnly}
              result={result}
              model={model}
              onTogglePiece={toggle}
            />
          </Panel>
        </div>
      </div>
      <Panel
        title="All lifts · governing chart load highlighted"
        className={fs.active ? "hidden" : ""}
      >
        <LiftSummary plan={value} result={result} onFocus={setSelected} />
      </Panel>
      <div className={fs.active ? "hidden" : ""}>
        <Disclaimer />
      </div>
      {fs.active && (
        <p className="shrink-0 text-xs text-[var(--ks-muted)]">
          {value.crane.chart.demo && (
            <strong className="text-[var(--ks-amber)]">
              Fictional demo chart · cannot issue.{" "}
            </strong>
          )}
          {readOnly && "Read-only. "}Planning aid only. The crane chart,
          operator and qualified lift director govern. Hidden overlays remain
          checked.
        </p>
      )}
    </div>
  );
}
