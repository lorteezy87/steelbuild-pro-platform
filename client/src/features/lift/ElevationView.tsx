import React, { useEffect, useRef, useState } from "react";
import type { Lift, LiftPlanData } from "@shared/lift";
import type { LiftOverlays } from "@shared/prefs";
import { poseAt, tableAClearanceFt } from "@shared/liftMath";
import { fmtLength, fmtNum } from "@/lib/format";
import { viewOverlays } from "./overlays";
export function ElevationView({
  plan,
  lift,
  t = 0.5,
  staticMode,
  overlays,
  fullHeight = false,
}: {
  plan: LiftPlanData;
  lift?: Lift;
  t?: number;
  staticMode?: boolean;
  overlays?: LiftOverlays;
  fullHeight?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 800, height: 350 });
  const visible = viewOverlays(overlays, staticMode);
  useEffect(() => {
    const el = svg.current;
    if (!fullHeight || staticMode || !el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0)
        setSize({ width: el.clientWidth, height: el.clientHeight });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [fullHeight, staticMode, !!lift]);
  if (!lift)
    return (
      <p className="p-5 text-sm text-[var(--ks-muted)]">
        Select a lift to view its elevation.
      </p>
    );
  const pose = poseAt(plan, lift, t),
    L = lift.boomLength ?? plan.crane.boomLength,
    c = plan.crane.position,
    ux = Math.cos(pose.slewAngle),
    uy = Math.sin(pose.slewAngle);
  const sections: {
    x0: number;
    x1: number;
    height: number;
    label: string;
    kv?: number;
    kind: string;
  }[] = [];
  for (const o of plan.obstacles) {
    if (o.kind === "zone") continue;
    if (o.kind === "structure") {
      let lo = 0,
        hi = L + Math.max(0, plan.crane.boomFootOffset);
      let hit = true;
      for (const [p, d, min, max] of [
        [c.x, ux, Math.min(o.a.x, o.b.x), Math.max(o.a.x, o.b.x)],
        [c.y, uy, Math.min(o.a.y, o.b.y), Math.max(o.a.y, o.b.y)],
      ]) {
        if (Math.abs(d) < 1e-9) {
          if (p < min || p > max) hit = false;
        } else {
          const a = (min - p) / d,
            b = (max - p) / d;
          lo = Math.max(lo, Math.min(a, b));
          hi = Math.min(hi, Math.max(a, b));
        }
      }
      if (hit && lo <= hi)
        sections.push({
          x0: lo,
          x1: hi,
          height: o.height,
          label: o.label,
          kind: o.kind,
        });
    } else {
      const vx = o.b.x - o.a.x,
        vy = o.b.y - o.a.y,
        den = ux * vy - uy * vx,
        dx = o.a.x - c.x,
        dy = o.a.y - c.y;
      if (Math.abs(den) > 1e-9) {
        const r = (dx * vy - dy * vx) / den,
          q = (dx * uy - dy * ux) / den;
        if (r >= 0 && q >= 0 && q <= 1 && r <= L + 60)
          sections.push({
            x0: r,
            x1: r,
            height: o.height,
            label: o.label,
            kv: o.kv,
            kind: o.kind,
          });
      } else if (Math.abs(dx * uy - dy * ux) < 0.5) {
        const a = dx * ux + dy * uy,
          b = (o.b.x - c.x) * ux + (o.b.y - c.y) * uy,
          r = Math.max(0, Math.min(a, b));
        if (Math.max(a, b) >= 0 && r <= L + 60)
          sections.push({
            x0: r,
            x1: Math.min(L + 60, Math.max(a, b)),
            height: o.height,
            label: o.label,
            kv: o.kv,
            kind: o.kind,
          });
      }
    }
  }
  const top = Math.max(
      L + plan.crane.boomFootHeight,
      pose.requiredHook + 15,
      ...sections.map(
        s => s.height + (s.kv ? (tableAClearanceFt(s.kv) ?? 0) : 0)
      )
    ),
    bottom = Math.min(-8, lift.pickElevation - 8, lift.setElevation - 8),
    radius = Math.max(
      L + 15,
      pose.radius + 15,
      ...sections.map(s => s.x1 + 15)
    );
  const width = fullHeight && !staticMode ? size.width : 800,
    height = fullHeight && !staticMode ? size.height : 350;
  const scale = Math.max(
      0.01,
      Math.min(
        Math.max(1, width - 100) / radius,
        Math.max(1, height - 85) / (top - bottom)
      )
    ),
    sx = (x: number) => 55 + x * scale,
    sy = (z: number) => height - 50 - (z - bottom) * scale,
    color = (name: string) => `var(--ks-${name})`,
    offset = plan.crane.boomFootOffset;
  return (
    <svg
      ref={svg}
      role="img"
      aria-label="Radial elevation through crane and current hook position"
      viewBox={`0 0 ${width} ${height}`}
      className="w-full bg-[var(--ks-surface)]"
      style={{
        height: fullHeight ? "100%" : undefined,
        minHeight: fullHeight ? 0 : staticMode ? 220 : 240,
      }}
    >
      <title>{`Elevation — ${pose.phase}, boom ${fmtNum(pose.boomAngle, 1)} degrees. Structures / lines crossing the current radial section only.`}</title>
      {!staticMode && visible.grid && (
        <g data-lift-overlay="grid" pointerEvents="none">
          {Array.from(
            { length: Math.min(50, Math.ceil(top / 10)) },
            (_, i) => (i + 1) * 10
          ).map(z => (
            <line
              key={z}
              x1={15}
              x2={width - 20}
              y1={sy(z)}
              y2={sy(z)}
              stroke={color("rule")}
            />
          ))}
          <path
            d={`M20 ${height - 25}h${10 * scale}`}
            stroke={color("ink")}
            strokeWidth={2}
          />
          <text x={20} y={height - 30} fontSize={11} fill={color("ink")}>
            {fmtLength(10)}
          </text>
        </g>
      )}
      <line
        x1={15}
        y1={sy(0)}
        x2={width - 20}
        y2={sy(0)}
        stroke={color("ink-2")}
        strokeWidth={2}
      />
      <text x={15} y={sy(0) + 15} fill={color("muted")} fontSize={11}>
        Grade
      </text>
      {sections.map((s, i) => (
        <g key={i}>
          {s.kind === "structure" ? (
            <rect
              x={sx(s.x0)}
              y={sy(s.height)}
              width={Math.max(1, (s.x1 - s.x0) * scale)}
              height={s.height * scale}
              fill={color("gray-soft")}
              stroke={color("ink-2")}
            />
          ) : (
            <>
              {visible.powerLineWorkZones && (
                <circle
                  data-lift-overlay="powerLineWorkZones"
                  cx={sx(s.x0)}
                  cy={sy(s.height)}
                  r={(s.kv! > 350 ? 50 : 20) * scale}
                  fill="none"
                  stroke={color("amber")}
                  strokeDasharray="8 5"
                >
                  <title>{`${s.kv! > 350 ? "50 ft" : "20 ft"} work-zone planning buffer`}</title>
                </circle>
              )}
              {visible.powerLineClearance && (
                <circle
                  data-lift-overlay="powerLineClearance"
                  cx={sx(s.x0)}
                  cy={sy(s.height)}
                  r={(tableAClearanceFt(s.kv!) ?? 0) * scale}
                  fill={color("red-soft")}
                  stroke={color("red")}
                  strokeDasharray="5 3"
                />
              )}
              <line
                x1={sx(s.x0)}
                y1={sy(s.height)}
                x2={sx(s.x1)}
                y2={sy(s.height)}
                stroke={color("red")}
                strokeWidth={3}
              />
              <circle
                cx={sx(s.x0)}
                cy={sy(s.height)}
                r={4}
                fill={color("red")}
              />
            </>
          )}
          {visible.obstacleLabels && (
            <text
              data-lift-overlay="obstacleLabels"
              x={sx(s.x0) + 4}
              y={sy(s.height) - 8}
              fontSize={11}
              fill={color(s.kv ? "red" : "ink-2")}
            >
              {s.label}
              {s.kv
                ? ` · ${s.kv} kV${staticMode || visible.powerLineClearance ? ` / ${tableAClearanceFt(s.kv) ?? "PE"} ft` : ""}`
                : ""}
              {!staticMode ? ` · h ${fmtLength(s.height)}` : ""}
            </text>
          )}
        </g>
      ))}
      <rect
        x={sx(-6)}
        y={sy(4)}
        width={12 * scale}
        height={4 * scale}
        fill={color("accent")}
      />
      <rect
        x={sx(-3)}
        y={sy(plan.crane.boomFootHeight)}
        width={6 * scale}
        height={Math.max(2, (plan.crane.boomFootHeight - 4) * scale)}
        fill={color("accent-soft")}
        stroke={color("accent")}
      />
      <circle
        cx={sx(offset)}
        cy={sy(plan.crane.boomFootHeight)}
        r={4}
        fill={color("ink-2")}
      />
      {pose.tip ? (
        <>
          <line
            x1={sx(offset)}
            y1={sy(plan.crane.boomFootHeight)}
            x2={sx(pose.radius)}
            y2={sy(pose.tip.z)}
            stroke={color("brand-ink")}
            strokeWidth={7}
          />
          <circle
            cx={sx(pose.radius)}
            cy={sy(pose.tip.z)}
            r={4}
            fill={color("brand-ink")}
          />
          <line
            x1={sx(pose.radius)}
            y1={sy(pose.tip.z)}
            x2={sx(pose.radius)}
            y2={sy(pose.hook.z)}
            stroke={color("ink-2")}
            strokeWidth={2}
          />
          {visible.dimensions && (
            <text
              data-lift-overlay="dimensions"
              x={sx(pose.radius) + 8}
              y={sy(pose.tip.z) - 4}
              fontSize={11}
              fill={color("ink-2")}
            >
              Tip {fmtLength(pose.tip.z)}
            </text>
          )}
          <line
            x1={sx(pose.radius) - 13}
            y1={sy(pose.hookMax!)}
            x2={sx(pose.radius) + 13}
            y2={sy(pose.hookMax!)}
            stroke={color("red")}
            strokeDasharray="3 2"
          />
        </>
      ) : (
        <text x={200} y={50} fill={color("red")} fontSize={16}>
          Unreachable boom geometry
        </text>
      )}
      <circle
        cx={sx(pose.radius)}
        cy={sy(pose.hook.z)}
        r={4}
        fill={color("accent")}
      />
      <line
        x1={sx(pose.radius)}
        y1={sy(pose.hook.z)}
        x2={sx(pose.radius) - 7 * scale}
        y2={sy(pose.loadBottomZ + lift.loadHeight)}
        stroke={color("accent")}
      />
      <line
        x1={sx(pose.radius)}
        y1={sy(pose.hook.z)}
        x2={sx(pose.radius) + 7 * scale}
        y2={sy(pose.loadBottomZ + lift.loadHeight)}
        stroke={color("accent")}
      />
      <rect
        x={sx(pose.radius) - 7 * scale}
        y={sy(pose.loadBottomZ + lift.loadHeight)}
        width={14 * scale}
        height={Math.max(2, lift.loadHeight * scale)}
        fill={color("orange-soft")}
        stroke={color("orange")}
      />
      {visible.dimensions && (
        <g data-lift-overlay="dimensions">
          <text
            x={sx(pose.radius) + 8}
            y={sy(pose.hook.z) + 4}
            fontSize={11}
            fill={color("ink-2")}
          >
            Hook {fmtLength(pose.hook.z)}
          </text>
          <line
            x1={sx(0)}
            y1={height - 20}
            x2={sx(pose.radius)}
            y2={height - 20}
            stroke={color("muted")}
          />
          <line
            x1={sx(0)}
            y1={height - 25}
            x2={sx(0)}
            y2={height - 15}
            stroke={color("muted")}
          />
          <line
            x1={sx(pose.radius)}
            y1={height - 25}
            x2={sx(pose.radius)}
            y2={height - 15}
            stroke={color("muted")}
          />
          <text
            x={(sx(0) + sx(pose.radius)) / 2}
            y={height - 5}
            fontSize={12}
            textAnchor="middle"
            fill={color("ink-2")}
          >
            Radius {fmtLength(pose.radius)}
          </text>
          <text x={25} y={22} fontSize={12} fill={color("ink-2")}>
            Boom {fmtLength(L)} · {fmtNum(pose.boomAngle, 1)}°
            {fullHeight && !staticMode ? "" : ` · ${pose.phase}`}
          </text>
        </g>
      )}
      <text
        data-lift-note="radial-section"
        x={25}
        y={39}
        fontSize={11}
        fill={color("muted")}
      >
        {fullHeight && !staticMode ? (
          <>
            <tspan x={25}>Current radial section only.</tspan>
            <tspan x={25} dy={14}>
              All obstacles still checked.
            </tspan>
          </>
        ) : (
          "Radial section; obstacles outside this section remain checked along the full path."
        )}
      </text>
    </svg>
  );
}
