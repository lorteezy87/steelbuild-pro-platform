import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";
import type { Lift, LiftPlanData, XY } from "@shared/lift";
import {
  craneEnvelopeRadius,
  poseAt,
  swingPath,
  tableAClearanceFt,
} from "@shared/liftMath";
import type { LiftOverlays } from "@shared/prefs";
import { fmtLength, fmtNum, fmtTons } from "@/lib/format";
import { hasLiftModelPosition, type LiftModelPiece } from "./modelPieces";
import { capacityBands, capacityLabelRadii, viewOverlays } from "./overlays";
import { SmallButton } from "./ui";
type Handle = {
  kind: "crane" | "heading" | "pick" | "set" | "obstacle" | "corner";
  id?: string;
  corner?: "a" | "b" | "ab" | "ba";
};
type Camera = { x: number; y: number; scale: number };
const color = (name: string) => `var(--ks-${name})`;
export function PlanView({
  plan,
  lift,
  t = 0.5,
  onChange,
  onSelectLift,
  readOnly,
  staticMode,
  snap = true,
  model = [],
  onTogglePiece,
  overlays,
  fullHeight = false,
}: {
  plan: LiftPlanData;
  lift?: Lift;
  t?: number;
  onChange?: (p: LiftPlanData) => void;
  onSelectLift?: (id: string) => void;
  readOnly?: boolean;
  staticMode?: boolean;
  snap?: boolean;
  model?: LiftModelPiece[];
  onTogglePiece?: (p: LiftModelPiece) => void;
  overlays?: LiftOverlays;
  fullHeight?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null),
    [width, setWidth] = useState(800),
    [measuredHeight, setHeight] = useState(400),
    height = staticMode ? 420 : fullHeight ? measuredHeight : 400;
  const visible = viewOverlays(overlays, staticMode);
  const positionedModel = useMemo(
    () => model.filter(hasLiftModelPosition),
    [model]
  );
  const bands = useMemo(() => capacityBands(plan, lift), [plan, lift]);
  const showModel = staticMode ? plan.showModel : visible.modelPieces;
  const [camera, setCamera] = useState<Camera>({
    x: plan.crane.position.x,
    y: plan.crane.position.y,
    scale: 2,
  });
  const [selected, select] = useState<Handle | null>(null);
  const pointers = useRef(new Map<number, XY>());
  const drag = useRef<{
    handle: Handle | null;
    start: XY;
    plan: LiftPlanData;
    camera: Camera;
  } | null>(null);
  const extent = useMemo(() => {
    const r = Math.max(
        ...plan.crane.chart.radii,
        plan.crane.boomLength,
        craneEnvelopeRadius(plan.crane)
      ),
      c = plan.crane.position,
      pts: XY[] = [
        { x: c.x - r, y: c.y - r },
        { x: c.x + r, y: c.y + r },
        ...plan.lifts.flatMap(l => [l.pick, l.set]),
        ...plan.obstacles.flatMap(o => [o.a, o.b]),
        ...(showModel
          ? positionedModel.flatMap(p => [
              { x: p.p0[0], y: p.p0[1] },
              { x: p.p1[0], y: p.p1[1] },
            ])
          : []),
      ];
    return {
      x0: Math.min(...pts.map(p => p.x)),
      x1: Math.max(...pts.map(p => p.x)),
      y0: Math.min(...pts.map(p => p.y)),
      y1: Math.max(...pts.map(p => p.y)),
    };
  }, [plan, positionedModel, showModel]);
  const fit = () =>
    setCamera({
      x: (extent.x0 + extent.x1) / 2,
      y: (extent.y0 + extent.y1) / 2,
      scale: Math.min(
        (width - 70) / Math.max(10, extent.x1 - extent.x0),
        (height - 70) / Math.max(10, extent.y1 - extent.y0)
      ),
    });
  useEffect(() => {
    if (!staticMode) fit();
  }, [width, height, staticMode]);
  useEffect(() => {
    if (staticMode) return;
    const el = svg.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setWidth(Math.max(1, el.clientWidth));
      if (fullHeight && el.clientHeight > 0)
        setHeight(Math.max(1, el.clientHeight));
    };
    const ob = new ResizeObserver(measure);
    ob.observe(el);
    measure();
    window.addEventListener("resize", measure);
    return () => {
      ob.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [staticMode, fullHeight]);
  const cam = staticMode
    ? {
        x: (extent.x0 + extent.x1) / 2,
        y: (extent.y0 + extent.y1) / 2,
        scale: Math.min(
          (width - 60) / Math.max(10, extent.x1 - extent.x0),
          (height - 60) / Math.max(10, extent.y1 - extent.y0)
        ),
      }
    : camera;
  const labelRadii = capacityLabelRadii(bands, cam.scale);
  const sx = (x: number) => width / 2 + (x - cam.x) * cam.scale,
    sy = (y: number) => height / 2 - (y - cam.y) * cam.scale;
  const local = (clientX: number, clientY: number): XY => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
  };
  const world = (p: XY, c = cam): XY => ({
    x: c.x + (p.x - width / 2) / c.scale,
    y: c.y - (p.y - height / 2) / c.scale,
  });
  useEffect(() => {
    const el = svg.current;
    if (!el || staticMode) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e.clientX, e.clientY),
        factor = Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.002);
      setCamera(c => {
        const before = world(p, c),
          scale = Math.max(0.025, Math.min(50, c.scale * factor));
        return {
          x: before.x - (p.x - width / 2) / scale,
          y: before.y + (p.y - height / 2) / scale,
          scale,
        };
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [width, height, staticMode]);
  const applyMove = (
    base: LiftPlanData,
    h: Handle,
    dx: number,
    dy: number,
    point?: XY
  ) => {
    const next = structuredClone(base),
      rounding = (v: number) =>
        Math.max(
          -20000,
          Math.min(20000, snap ? Math.round(v) : Math.round(v * 100) / 100)
        ),
      move = (p: XY) => ({ x: rounding(p.x + dx), y: rounding(p.y + dy) });
    if (h.kind === "crane") next.crane.position = move(base.crane.position);
    if (h.kind === "heading") {
      const center = base.crane.position,
        handleRadius = Math.max(20, base.crane.outriggerSpread.length / 2 + 5),
        p = point ?? {
          x:
            center.x +
            handleRadius * Math.cos((base.crane.heading * Math.PI) / 180) +
            dx,
          y:
            center.y +
            handleRadius * Math.sin((base.crane.heading * Math.PI) / 180) +
            dy,
        };
      next.crane.heading =
        (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
    }
    if (h.kind === "pick" || h.kind === "set") {
      const l = next.lifts.find(l => l.id === h.id);
      if (l) l[h.kind] = move(l[h.kind]);
    }
    if (h.kind === "obstacle" || h.kind === "corner") {
      const o = next.obstacles.find(o => o.id === h.id);
      if (o) {
        if (h.kind === "obstacle") {
          o.a = move(o.a);
          o.b = move(o.b);
        } else if (h.corner === "ab") {
          o.a.x = rounding(o.a.x + dx);
          o.b.y = rounding(o.b.y + dy);
        } else if (h.corner === "ba") {
          o.b.x = rounding(o.b.x + dx);
          o.a.y = rounding(o.a.y + dy);
        } else o[h.corner ?? "a"] = move(o[h.corner ?? "a"]);
      }
    }
    onChange?.(next);
  };
  const start = (e: RPointerEvent, handle: Handle | null) => {
    if (staticMode) return;
    e.stopPropagation();
    e.preventDefault();
    const p = local(e.clientX, e.clientY);
    pointers.current.set(e.pointerId, p);
    svg.current?.setPointerCapture(e.pointerId);
    svg.current?.focus();
    if (handle) {
      select(handle);
      if (handle.kind === "pick" || handle.kind === "set")
        onSelectLift?.(handle.id!);
    }
    drag.current = {
      handle: readOnly ? null : handle,
      start: p,
      plan: structuredClone(plan),
      camera,
    };
  };
  const move = (e: RPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const prev = [...pointers.current.values()],
      p = local(e.clientX, e.clientY);
    pointers.current.set(e.pointerId, p);
    const next = [...pointers.current.values()];
    if (next.length >= 2 && prev.length >= 2) {
      const mid = (ps: XY[]) => ({
          x: (ps[0].x + ps[1].x) / 2,
          y: (ps[0].y + ps[1].y) / 2,
        }),
        oldMid = mid(prev),
        newMid = mid(next),
        ratio =
          Math.hypot(next[0].x - next[1].x, next[0].y - next[1].y) /
          Math.max(1, Math.hypot(prev[0].x - prev[1].x, prev[0].y - prev[1].y));
      setCamera(c => {
        const anchor = world(oldMid, c),
          scale = Math.max(0.025, Math.min(50, c.scale * ratio));
        return {
          x: anchor.x - (newMid.x - width / 2) / scale,
          y: anchor.y + (newMid.y - height / 2) / scale,
          scale,
        };
      });
      drag.current = null;
      return;
    }
    const d = drag.current;
    if (!d) return;
    if (d.handle) {
      const a = world(d.start, d.camera),
        b = world(p, d.camera);
      applyMove(d.plan, d.handle, b.x - a.x, b.y - a.y, b);
    } else
      setCamera({
        ...d.camera,
        x: d.camera.x - (p.x - d.start.x) / d.camera.scale,
        y: d.camera.y + (p.y - d.start.y) / d.camera.scale,
      });
  };
  const end = (e: RPointerEvent) => {
    pointers.current.delete(e.pointerId);
    drag.current = null;
  };
  const handle = (at: XY, h: Handle, fill: string, label: string) => (
    <g
      key={`${h.kind}:${h.id ?? ""}:${h.corner ?? ""}`}
      onPointerDown={e => start(e, h)}
      style={{ cursor: readOnly ? "default" : "grab" }}
    >
      <circle cx={sx(at.x)} cy={sy(at.y)} r={24} fill="transparent" />
      <circle
        cx={sx(at.x)}
        cy={sy(at.y)}
        r={
          selected?.kind === h.kind &&
          selected?.id === h.id &&
          selected?.corner === h.corner
            ? 8
            : 6
        }
        fill={fill}
        stroke={color("paper")}
        strokeWidth={2}
      />
      <title>{label}</title>
    </g>
  );
  const pth = (points: XY[]) =>
    points.map((p, i) => `${i ? "L" : "M"}${sx(p.x)},${sy(p.y)}`).join(" ");
  const gridStep = Math.pow(10, Math.floor(Math.log10(70 / cam.scale))),
    step =
      (70 / cam.scale / gridStep >= 5
        ? 5
        : 70 / cam.scale / gridStep >= 2
          ? 2
          : 1) * gridStep,
    x0 = cam.x - width / cam.scale / 2,
    y0 = cam.y - height / cam.scale / 2;
  const gridX = Array.from(
      { length: Math.min(60, Math.ceil(width / cam.scale / step) + 2) },
      (_, i) => Math.ceil(x0 / step) * step + i * step
    ),
    gridY = Array.from(
      { length: Math.min(60, Math.ceil(height / cam.scale / step) + 2) },
      (_, i) => Math.ceil(y0 / step) * step + i * step
    );
  const c = plan.crane.position,
    pose = lift ? poseAt(plan, lift, t) : null,
    reach = Math.max(
      0,
      craneEnvelopeRadius(plan.crane),
      Math.abs(plan.crane.boomFootOffset),
      plan.crane.boomFootOffset +
        (lift?.boomLength ?? plan.crane.boomLength) *
          Math.cos((plan.crane.minBoomAngle * Math.PI) / 180)
    ),
    heading = (plan.crane.heading * Math.PI) / 180;
  const headingHandle = {
    x:
      c.x +
      Math.max(20, plan.crane.outriggerSpread.length / 2 + 5) *
        Math.cos(heading),
    y:
      c.y +
      Math.max(20, plan.crane.outriggerSpread.length / 2 + 5) *
        Math.sin(heading),
  };
  const modelPath = useMemo(
    () =>
      showModel
        ? positionedModel
            .filter(p => !p.imported)
            .map(
              p =>
                `M${sx(p.p0[0])},${sy(p.p0[1])}L${sx(p.p1[0])},${sy(p.p1[1])}`
            )
            .join(" ")
        : "",
    [positionedModel, showModel, cam.x, cam.y, cam.scale, width, height]
  );
  const pickModel = (e: RPointerEvent) => {
    if (readOnly || !onTogglePiece || !lift) return;
    e.stopPropagation();
    const at = world(local(e.clientX, e.clientY));
    let best: LiftModelPiece | null = null,
      distance = 12 / cam.scale;
    for (const p of positionedModel) {
      const dx = p.p1[0] - p.p0[0],
        dy = p.p1[1] - p.p0[1],
        n = dx * dx + dy * dy,
        u = n
          ? Math.max(
              0,
              Math.min(1, ((at.x - p.p0[0]) * dx + (at.y - p.p0[1]) * dy) / n)
            )
          : 0,
        d = Math.hypot(at.x - p.p0[0] - u * dx, at.y - p.p0[1] - u * dy);
      if (d < distance) {
        best = p;
        distance = d;
      }
    }
    if (best) onTogglePiece(best);
  };
  return (
    <div
      className={
        fullHeight ? "flex h-full min-h-0 min-w-0 flex-col" : "min-w-0"
      }
    >
      {!staticMode && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
          <span
            className={`${fullHeight ? "hidden sm:inline" : ""} text-xs text-[var(--ks-muted)]`}
          >
            Drag handles · wheel / pinch zoom · arrows nudge{" "}
            {snap ? "· 1 ft snap" : ""}
          </span>
          <SmallButton onClick={fit}>Fit</SmallButton>
        </div>
      )}
      <svg
        ref={svg}
        role="img"
        aria-label="Lift plan, north up, dimensions in feet"
        tabIndex={staticMode ? undefined : 0}
        className={`w-full bg-[var(--ks-surface)] outline-offset-2 ${fullHeight ? "min-h-0 flex-1" : ""}`}
        style={{
          height: fullHeight ? 0 : height,
          touchAction: staticMode ? "auto" : "none",
        }}
        viewBox={`0 0 ${width} ${height}`}
        onPointerDown={e => start(e, null)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={e => {
          if (
            readOnly ||
            !selected ||
            !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
          )
            return;
          e.preventDefault();
          const n = e.shiftKey ? 10 : 1;
          applyMove(
            plan,
            selected,
            e.key === "ArrowRight" ? n : e.key === "ArrowLeft" ? -n : 0,
            e.key === "ArrowUp" ? n : e.key === "ArrowDown" ? -n : 0
          );
        }}
      >
        <title>
          Plan view — load footprint is a point; drag crane, heading, pick, set
          and obstacles.
        </title>
        {visible.grid && (
          <g data-lift-overlay="grid" pointerEvents="none">
            {gridX.map(x => (
              <g key={`x${x}`}>
                <line
                  x1={sx(x)}
                  y1={0}
                  x2={sx(x)}
                  y2={height}
                  stroke={color("rule")}
                />
                <text
                  x={sx(x) + 3}
                  y={height - 5}
                  fontSize={10}
                  fill={color("muted")}
                >
                  {fmtNum(x, step < 1 ? 1 : 0)} ft
                </text>
              </g>
            ))}
            {gridY.map(y => (
              <g key={`y${y}`}>
                <line
                  x1={0}
                  y1={sy(y)}
                  x2={width}
                  y2={sy(y)}
                  stroke={color("rule")}
                />
                <text x={3} y={sy(y) - 3} fontSize={10} fill={color("muted")}>
                  {fmtNum(y, step < 1 ? 1 : 0)} ft
                </text>
              </g>
            ))}
            {!staticMode && (
              <g transform={`translate(20 ${height - 30})`}>
                <path
                  d={`M0 -4 V4 M0 0 H${step * cam.scale} M${step * cam.scale} -4 V4`}
                  fill="none"
                  stroke={color("ink")}
                  strokeWidth={2}
                />
                <text x={0} y={-8} fontSize={12} fill={color("ink")}>
                  {fmtLength(step)}
                </text>
              </g>
            )}
          </g>
        )}
        {visible.criticalZone && (
          <g data-lift-overlay="criticalZone" pointerEvents="none">
            {bands
              .filter(b => b.critical && b.radius > b.innerRadius)
              .map(b => {
                const ring = (r: number) =>
                  `M${sx(c.x) - r * cam.scale},${sy(c.y)}a${r * cam.scale},${r * cam.scale} 0 1,0 ${2 * r * cam.scale},0a${r * cam.scale},${r * cam.scale} 0 1,0 ${-2 * r * cam.scale},0`;
                return (
                  <path
                    key={b.radius}
                    d={`${ring(b.radius)} ${ring(b.innerRadius)}`}
                    fill={color("amber")}
                    opacity={0.16}
                    fillRule="evenodd"
                  >
                    <title>{`Critical-lift band: ${fmtLength(b.innerRadius)}–${fmtLength(b.radius)} · ${fmtNum(b.pct, 1)}% of chart; threshold ${plan.criticalPct}%`}</title>
                  </path>
                );
              })}
          </g>
        )}
        {visible.chartRadii && (
          <g data-lift-overlay="chartRadii" pointerEvents="none">
            {plan.crane.chart.radii.map(r => (
              <circle
                key={r}
                cx={sx(c.x)}
                cy={sy(c.y)}
                r={r * cam.scale}
                fill="none"
                stroke={color("rule")}
                strokeDasharray="3 5"
              />
            ))}
          </g>
        )}
        {visible.capacityRings && (
          <g data-lift-overlay="capacityRings" pointerEvents="none">
            {bands.map(b => (
              <g key={b.radius}>
                <circle
                  cx={sx(c.x)}
                  cy={sy(c.y)}
                  r={b.radius * cam.scale}
                  fill="none"
                  stroke={color(
                    b.capacity.grossLb == null ? "muted" : "accent"
                  )}
                  strokeDasharray={b.capacity.grossLb == null ? "2 6" : "5 4"}
                />
                {labelRadii.has(b.radius) && (
                  <text
                    x={sx(c.x) + 5}
                    y={sy(c.y + b.radius) - 3}
                    fontSize={11}
                    fill={color("ink")}
                    paintOrder="stroke"
                    stroke={color("surface")}
                    strokeWidth={3}
                  >
                    {fmtLength(b.radius)} ·{" "}
                    {b.capacity.grossLb == null
                      ? "Not rated"
                      : fmtTons(b.capacity.grossLb / 2000)}
                  </text>
                )}
                <title>{`${fmtLength(b.radius)} · ${b.capacity.grossLb == null ? "Not rated" : fmtTons(b.capacity.grossLb / 2000)}`}</title>
              </g>
            ))}
          </g>
        )}
        <circle
          cx={sx(c.x)}
          cy={sy(c.y)}
          r={reach * cam.scale}
          fill="none"
          stroke={color("accent")}
          strokeDasharray="8 5"
        />
        {modelPath && (
          <>
            <path
              d={modelPath}
              fill="none"
              stroke={color("ink-2")}
              strokeWidth={2}
              opacity={0.45}
            />
            <path
              d={modelPath}
              fill="none"
              stroke="transparent"
              strokeWidth={18}
              onPointerDown={pickModel}
            />
          </>
        )}
        {showModel &&
          !staticMode &&
          positionedModel
            .filter(p => p.imported)
            .map(p => (
              <g
                key={p.key}
                data-lift-overlay="modelPieces"
                onPointerDown={e => {
                  e.stopPropagation();
                  if (!readOnly && lift) onTogglePiece?.(p);
                }}
                style={{ cursor: readOnly ? "default" : "pointer" }}
              >
                <circle
                  cx={sx(p.p0[0])}
                  cy={sy(p.p0[1])}
                  r={24}
                  fill="transparent"
                />
                <circle
                  cx={sx(p.p0[0])}
                  cy={sy(p.p0[1])}
                  r={5}
                  fill={color(
                    lift?.pieces.some(q => q.key === p.key) ? "orange" : "ink-2"
                  )}
                  stroke={color("paper")}
                  strokeWidth={1.5}
                />
                <title>{`${p.mark}${p.lb != null ? ` · ${fmtTons(p.lb / 2000)}` : " · Weight unknown"} · IFC centre only, verify load dimensions`}</title>
              </g>
            ))}
        {showModel && lift && (
          <path
            d={positionedModel
              .filter(p => !p.imported)
              .filter(p => lift.pieces.some(q => q.key === p.key))
              .map(p =>
                pth([
                  { x: p.p0[0], y: p.p0[1] },
                  { x: p.p1[0], y: p.p1[1] },
                ])
              )
              .join(" ")}
            fill="none"
            stroke={color("orange")}
            strokeWidth={4}
            pointerEvents="none"
          />
        )}
        {plan.obstacles.map(o => (
          <g key={o.id}>
            {o.kind === "powerline" ? (
              <>
                {visible.powerLineWorkZones && (
                  <line
                    data-lift-overlay="powerLineWorkZones"
                    x1={sx(o.a.x)}
                    y1={sy(o.a.y)}
                    x2={sx(o.b.x)}
                    y2={sy(o.b.y)}
                    stroke={color("amber")}
                    strokeWidth={(o.kv > 350 ? 50 : 20) * 2 * cam.scale}
                    opacity={0.09}
                    strokeLinecap="round"
                    pointerEvents="none"
                  >
                    <title>{`${o.kv > 350 ? "50 ft" : "20 ft"} work-zone planning buffer · not authorization to lift`}</title>
                  </line>
                )}
                {visible.powerLineClearance && (
                  <line
                    data-lift-overlay="powerLineClearance"
                    x1={sx(o.a.x)}
                    y1={sy(o.a.y)}
                    x2={sx(o.b.x)}
                    y2={sy(o.b.y)}
                    stroke={color("red")}
                    strokeWidth={(tableAClearanceFt(o.kv) ?? 0) * 2 * cam.scale}
                    opacity={0.12}
                    strokeLinecap="round"
                  />
                )}
                <line
                  x1={sx(o.a.x)}
                  y1={sy(o.a.y)}
                  x2={sx(o.b.x)}
                  y2={sy(o.b.y)}
                  stroke={color("red")}
                  strokeWidth={3}
                  onPointerDown={e => start(e, { kind: "obstacle", id: o.id })}
                />
              </>
            ) : (
              <rect
                x={sx(Math.min(o.a.x, o.b.x))}
                y={sy(Math.max(o.a.y, o.b.y))}
                width={Math.abs(o.b.x - o.a.x) * cam.scale}
                height={Math.abs(o.b.y - o.a.y) * cam.scale}
                fill={color(o.kind === "zone" ? "amber-soft" : "gray-soft")}
                stroke={color(o.kind === "zone" ? "amber" : "ink-2")}
                strokeDasharray={o.kind === "zone" ? "5 3" : undefined}
                onPointerDown={e => start(e, { kind: "obstacle", id: o.id })}
              />
            )}
            {visible.obstacleLabels && (
              <text
                data-lift-overlay="obstacleLabels"
                x={sx(o.a.x) + 8}
                y={sy(o.a.y) - 10}
                fill={color("ink-2")}
                fontSize={11}
                pointerEvents="none"
              >
                {o.label}
                {o.kind === "powerline" ? ` · ${o.kv} kV` : ""}
                {!staticMode && o.kind !== "zone"
                  ? ` · h ${fmtLength(o.height)}`
                  : ""}
                {!staticMode &&
                o.kind === "powerline" &&
                visible.powerLineClearance
                  ? ` · Table A ${tableAClearanceFt(o.kv) == null ? "utility / PE required" : fmtLength(tableAClearanceFt(o.kv))}`
                  : ""}
                {!staticMode &&
                o.kind === "powerline" &&
                visible.powerLineWorkZones
                  ? ` · ${o.kv > 350 ? "50 ft" : "20 ft"} work zone`
                  : ""}
              </text>
            )}
            {!staticMode && (
              <>
                {handle(
                  o.a,
                  { kind: "corner", id: o.id, corner: "a" },
                  color(o.kind === "powerline" ? "red" : "ink-2"),
                  `${o.label}: endpoint / corner A`
                )}
                {handle(
                  o.b,
                  { kind: "corner", id: o.id, corner: "b" },
                  color(o.kind === "powerline" ? "red" : "ink-2"),
                  `${o.label}: endpoint / corner B`
                )}
                {o.kind !== "powerline" && (
                  <>
                    {handle(
                      { x: o.a.x, y: o.b.y },
                      { kind: "corner", id: o.id, corner: "ab" },
                      color("ink-2"),
                      `${o.label}: corner`
                    )}
                    {handle(
                      { x: o.b.x, y: o.a.y },
                      { kind: "corner", id: o.id, corner: "ba" },
                      color("ink-2"),
                      `${o.label}: corner`
                    )}
                  </>
                )}
              </>
            )}
          </g>
        ))}
        <g
          transform={`translate(${sx(c.x)} ${sy(c.y)}) rotate(${-plan.crane.heading})`}
        >
          {visible.craneEnvelope && (
            <rect
              data-lift-overlay="craneEnvelope"
              x={(-plan.crane.outriggerSpread.length * cam.scale) / 2}
              y={(-plan.crane.outriggerSpread.width * cam.scale) / 2}
              width={plan.crane.outriggerSpread.length * cam.scale}
              height={plan.crane.outriggerSpread.width * cam.scale}
              fill={color("accent-soft")}
              stroke={color("accent")}
            />
          )}
          <rect
            x={-7 * cam.scale}
            y={-3 * cam.scale}
            width={14 * cam.scale}
            height={6 * cam.scale}
            fill={color("accent")}
          />
        </g>
        {visible.craneEnvelope && (
          <g data-lift-overlay="craneEnvelope" pointerEvents="none">
            <circle
              cx={sx(c.x)}
              cy={sy(c.y)}
              r={plan.crane.tailSwing * cam.scale}
              fill="none"
              stroke={color("orange")}
              strokeDasharray="5 3"
            />
            <circle
              cx={sx(c.x)}
              cy={sy(c.y)}
              r={craneEnvelopeRadius(plan.crane) * cam.scale}
              fill="none"
              stroke={color("orange")}
              strokeDasharray="2 4"
              pointerEvents="none"
            >
              <title>
                Power-line equipment envelope: tail swing / outrigger
                half-diagonal
              </title>
            </circle>
          </g>
        )}
        <line
          x1={sx(c.x)}
          y1={sy(c.y)}
          x2={sx(headingHandle.x)}
          y2={sy(headingHandle.y)}
          stroke={color("accent")}
        />
        {lift && visible.swingPath && (
          <path
            data-lift-overlay="swingPath"
            d={pth(swingPath(plan, lift))}
            fill="none"
            stroke={color("accent")}
            strokeWidth={2}
            strokeDasharray="6 3"
          />
        )}
        {plan.lifts.map(l => (
          <g key={l.id}>
            {handle(
              l.pick,
              { kind: "pick", id: l.id },
              color("green"),
              `${l.name}: pick`
            )}
            {handle(
              l.set,
              { kind: "set", id: l.id },
              color("orange"),
              `${l.name}: set`
            )}
            <text
              x={sx(l.pick.x) + 9}
              y={sy(l.pick.y) + 16}
              fontSize={11}
              fill={color("green")}
              pointerEvents="none"
            >
              Pick
            </text>
            <text
              x={sx(l.set.x) + 9}
              y={sy(l.set.y) + 16}
              fontSize={11}
              fill={color("orange")}
              pointerEvents="none"
            >
              Set
            </text>
          </g>
        ))}
        {pose && (
          <>
            <line
              x1={sx(pose.foot.x)}
              y1={sy(pose.foot.y)}
              x2={sx(pose.hook.x)}
              y2={sy(pose.hook.y)}
              stroke={color("brand-ink")}
              strokeWidth={5}
              pointerEvents="none"
            />
            <circle
              cx={sx(pose.hook.x)}
              cy={sy(pose.hook.y)}
              r={8}
              fill={color("brand")}
              stroke={color("ink")}
              pointerEvents="none"
            />
            {!staticMode && visible.dimensions && (
              <g data-lift-overlay="dimensions" pointerEvents="none">
                <line
                  x1={sx(c.x)}
                  y1={sy(c.y)}
                  x2={sx(pose.hook.x)}
                  y2={sy(pose.hook.y)}
                  stroke={color("muted")}
                  strokeDasharray="3 3"
                />
                <text
                  x={(sx(c.x) + sx(pose.hook.x)) / 2 + 8}
                  y={(sy(c.y) + sy(pose.hook.y)) / 2 - 8}
                  fontSize={12}
                  fill={color("ink")}
                  paintOrder="stroke"
                  stroke={color("surface")}
                  strokeWidth={3}
                >
                  R {fmtLength(pose.radius)}
                </text>
              </g>
            )}
          </>
        )}
        {handle(c, { kind: "crane" }, color("accent"), "Crane center")}
        {!staticMode &&
          handle(
            headingHandle,
            { kind: "heading" },
            color("accent"),
            "Carrier heading"
          )}
        {visible.northArrow && (
          <g transform={`translate(${width - 28} 35)`} fill={color("ink-2")}>
            <path d="M0 -18 L-6 -4 L0 -8 L6 -4 Z" />
            <line y1={-8} y2={12} stroke={color("ink-2")} />
            <text x={0} y={-23} textAnchor="middle" fontSize={12}>
              N
            </text>
          </g>
        )}
      </svg>
      {!staticMode && showModel && model.length > 0 && (
        <p
          className={`${fullHeight ? "hidden sm:block" : ""} shrink-0 px-3 py-2 text-xs text-[var(--ks-muted)]`}
        >
          {fullHeight ? (
            `${model.length} members · tap to select · IFC centres only`
          ) : (
            <>
              {model.length} model members · tap a member to include / remove it
              from this lift. Orange = selected load. IFC dots are centres only;
              members without centres are available in the Inspector.
            </>
          )}
        </p>
      )}
    </div>
  );
}
