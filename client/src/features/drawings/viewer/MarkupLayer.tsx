/** Markups drawn in SVG whose user units are page units. k = screen px per page unit (strokes and tags stay a fixed screen size). */
import { memo, type ReactNode } from "react";
import {
  STATUS_COLORS,
  bbox,
  centroid,
  cloudArcs,
  dashOf,
  lookOf,
  measureText,
  runLength,
  dist,
  toPage,
  type Bounds,
  type Mark,
  type MarkStyle,
  type P2,
} from "./marks";
import {
  LINE_HEIGHT,
  boxText,
  fontSize,
  leaderOf,
  stampText,
  textBox,
} from "./words";

const HALO = "#fbfaf8";
const MONO = "IBM Plex Mono, ui-monospace, monospace";
/** What the PDF prints with, so words wrap the same in both. */
export const SHEET_FONT = "Helvetica, Arial, sans-serif";

export type ShapeProps = {
  kind: string;
  pts: P2[];
  color: string;
  style?: MarkStyle | null;
  /** N1… shown in a tag at the first point */
  tag?: string | null;
  /** a reviewed markup carries its status colour as a dot */
  status?: string;
  /** the note (text markups show it on the drawing) */
  note?: string | null;
  k: number;
  W: number;
  H: number;
  fpu: number | null;
  /** a shape being drawn (no tag, measurements live) */
  live?: boolean;
};

const at = (pts: P2[]) => pts.map(p => p.join(",")).join(" ");
const cloudPath = (b: Bounds, W: number, H: number) =>
  `M${b.x} ${b.y}` +
  cloudArcs(b.x, b.y, b.w, b.h, W, H)
    .map(q => ` A${q.r} ${q.r} 0 0 1 ${q.x} ${q.y}`)
    .join("");
/** The middle of a run of points, measured along it. */
function middle(pts: P2[]): P2 {
  let left = runLength(pts) / 2;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (d >= left && d > 0) {
      const t = left / d;
      return [
        pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
        pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
      ];
    }
    left -= d;
  }
  return pts[0];
}

export function Shape({
  kind,
  pts,
  color: col,
  style,
  tag,
  status,
  note,
  k,
  W,
  H,
  fpu,
  live,
}: ShapeProps) {
  if (!pts.length) return null;
  const look = lookOf(kind, col, style),
    fs = fontSize(W, H, look.size);
  const a = pts[0],
    b = pts[pts.length - 1],
    box = bbox(pts);
  const line = {
    stroke: col,
    strokeWidth: look.w / k,
    strokeDasharray: dashOf(look.dash, look.w / k)?.join(" "),
    strokeLinejoin: "round" as const,
    strokeLinecap: look.dash === "dotted" ? ("butt" as const) : undefined,
  };
  const fill = look.fill
    ? { fill: look.fill, fillOpacity: look.fillOpacity }
    : { fill: "none" };
  const label = (t: string, p: P2) => (
    <text
      x={p[0]}
      y={p[1]}
      fontSize={13 / k}
      fill={col}
      textAnchor="middle"
      fontFamily={MONO}
      stroke={HALO}
      strokeWidth={3 / k}
      paintOrder="stroke"
    >
      {t}
    </text>
  );
  const head = (tip: P2, from: P2) => {
    const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0]),
      hl = (8 + look.w * 1.8) / k;
    return (
      <polygon
        points={at([
          tip,
          [
            tip[0] - hl * Math.cos(ang - 0.4),
            tip[1] - hl * Math.sin(ang - 0.4),
          ],
          [
            tip[0] - hl * Math.cos(ang + 0.4),
            tip[1] - hl * Math.sin(ang + 0.4),
          ],
        ])}
        fill={col}
      />
    );
  };
  const tick = (p: P2, from: P2) => {
    const ang = Math.atan2(p[1] - from[1], p[0] - from[0]),
      nx = (-Math.sin(ang) * 6) / k,
      ny = (Math.cos(ang) * 6) / k;
    return (
      <line
        x1={p[0] - nx}
        y1={p[1] - ny}
        x2={p[0] + nx}
        y2={p[1] + ny}
        stroke={col}
        strokeWidth={line.strokeWidth}
      />
    );
  };
  /** A callout's or cloud note's words in their box, with the line to what they are about. */
  const words = () => {
    const wb = textBox(kind, pts);
    if (!wb) return null;
    const run = leaderOf(kind, pts, W, H),
      boxFill = kind === "callout" && look.fill ? fill : { fill: HALO };
    return (
      <>
        {run.length > 0 && <polyline points={at(run)} fill="none" {...line} />}
        {kind === "callout" && run.length > 1 && head(a, run[run.length - 2])}
        <rect
          x={wb.x}
          y={wb.y}
          width={wb.w}
          height={wb.h}
          {...boxFill}
          stroke={col}
          strokeWidth={line.strokeWidth}
        />
        {boxText(wb, note ?? "", fs).map((l, i) => (
          <text
            key={i}
            x={l.at[0]}
            y={l.at[1]}
            fontSize={fs}
            fill={col}
            fontFamily={SHEET_FONT}
          >
            {l.t}
          </text>
        ))}
      </>
    );
  };

  let body: ReactNode = null;
  if (kind === "rect")
    body = (
      <rect
        x={box.x}
        y={box.y}
        width={box.w}
        height={box.h}
        {...fill}
        {...line}
      />
    );
  else if (kind === "highlight")
    body = <rect x={box.x} y={box.y} width={box.w} height={box.h} {...fill} />;
  else if (kind === "ellipse")
    body = (
      <ellipse
        cx={box.x + box.w / 2}
        cy={box.y + box.h / 2}
        rx={box.w / 2}
        ry={box.h / 2}
        {...fill}
        {...line}
      />
    );
  else if (kind === "cloud")
    body = <path d={cloudPath(box, W, H)} {...fill} {...line} />;
  else if (kind === "cloudnote")
    body = (
      <>
        <path d={cloudPath(bbox(pts.slice(0, 2)), W, H)} {...fill} {...line} />
        {words()}
      </>
    );
  else if (kind === "callout")
    body =
      pts.length < 3 ? (
        <>
          <polyline points={at(pts)} fill="none" {...line} />
          {head(a, b)}
        </>
      ) : (
        words()
      );
  else if (kind === "stamp")
    body = (
      <>
        <rect
          x={box.x}
          y={box.y}
          width={box.w}
          height={box.h}
          rx={box.h * 0.08}
          fill={HALO}
          fillOpacity={0.85}
          stroke={col}
          strokeWidth={box.h * 0.045}
        />
        {stampText(box, note ?? "").map((l, i) => (
          <text
            key={i}
            x={l.at[0]}
            y={l.at[1]}
            fontSize={l.fs}
            fontWeight={l.bold ? 700 : 400}
            fill={col}
            textAnchor="middle"
            fontFamily={SHEET_FONT}
          >
            {l.t}
          </text>
        ))}
      </>
    );
  else if (["arrow", "line", "length", "cal"].includes(kind)) {
    const text =
      kind === "length"
        ? measureText("length", pts, fpu)
        : kind === "cal"
          ? "known length"
          : "";
    const mid = middle(pts),
      ends = pts.length > 1 && kind !== "line";
    body = (
      <>
        <polyline points={at(pts)} fill="none" {...line} />
        {ends && kind === "arrow" && head(b, pts[pts.length - 2])}
        {ends && kind !== "arrow" && tick(a, pts[1])}
        {ends && kind !== "arrow" && tick(b, pts[pts.length - 2])}
        {text && pts.length > 1 && label(text, [mid[0], mid[1] - 6 / k])}
      </>
    );
  } else if (kind.startsWith("plugin:"))
    body = (
      <polyline
        points={at(pts)}
        fill="none"
        stroke={col}
        strokeWidth={3.2 / k}
        strokeLinecap="round"
      />
    );
  else if (kind === "area" || kind === "polygon")
    body = (
      <>
        <polygon points={at(pts)} {...fill} {...line} />
        {kind === "area" &&
          pts.length >= 3 &&
          label(measureText("area", pts, fpu), centroid(pts))}
      </>
    );
  else if (kind === "count")
    body = pts.map((p, i) => (
      <g key={i}>
        <circle cx={p[0]} cy={p[1]} r={9 / k} fill={col} fillOpacity={0.9} />
        <text
          x={p[0]}
          y={p[1] + 4 / k}
          fontSize={10 / k}
          textAnchor="middle"
          fill={HALO}
          fontFamily={MONO}
        >
          {i + 1}
        </text>
      </g>
    ));
  else if (kind === "pen")
    body = (
      <polyline
        points={at(pts)}
        fill="none"
        {...line}
        strokeLinecap={line.strokeLinecap ?? "round"}
      />
    );
  else if (kind === "text")
    body = (
      <text
        fontSize={fs}
        fill={col}
        fontWeight={600}
        stroke={HALO}
        strokeWidth={fs * 0.3125}
        paintOrder="stroke"
      >
        {(note || "").split("\n").map((t, i) => (
          <tspan key={i} x={a[0]} y={a[1] + i * fs * LINE_HEIGHT}>
            {t}
          </tspan>
        ))}
      </text>
    );
  else if (kind === "note") {
    const r = 9 / k;
    body = (
      <>
        <path
          d={`M${a[0]} ${a[1]} l${-r * 0.7} ${-r * 1.4} a${r} ${r} 0 1 1 ${r * 1.4} 0 z`}
          fill={col}
          stroke={HALO}
          strokeWidth={1.5 / k}
        />
        <circle cx={a[0]} cy={a[1] - r * 2} r={r * 0.4} fill={HALO} />
        {!live && tag && (
          <text
            x={a[0] + r * 1.2}
            y={a[1] - r * 1.6}
            fontSize={11 / k}
            fill={col}
            fontFamily={MONO}
            stroke={HALO}
            strokeWidth={3 / k}
            paintOrder="stroke"
          >
            {tag}
          </text>
        )}
      </>
    );
  }

  const dot = !live && status ? STATUS_COLORS[status] : undefined;
  // text hangs up from its point, so its tag and dot go above the words
  const top = kind === "text" ? a[1] - fontSize(W, H, look.size) : a[1];
  return (
    <g opacity={look.opacity}>
      {body}
      {!live && tag && kind !== "note" && (
        <g>
          <rect
            x={a[0] + 4 / k}
            y={top - 18 / k}
            width={(tag.length * 7 + 8) / k}
            height={15 / k}
            fill="#1b1f23"
          />
          <text
            x={a[0] + 8 / k}
            y={top - 7 / k}
            fontSize={11 / k}
            fill={HALO}
            fontFamily={MONO}
          >
            {tag}
          </text>
        </g>
      )}
      {dot && (
        <circle
          cx={a[0] - 4 / k}
          cy={top - 10 / k}
          r={5 / k}
          fill={dot}
          stroke={HALO}
          strokeWidth={1.5 / k}
        />
      )}
    </g>
  );
}

type LayerProps = {
  marks: Mark[];
  W: number;
  H: number;
  k: number;
  fpu: number | null;
  /** markups being moved or reshaped: their live points (page units) */
  edit: Map<number, P2[]> | null;
  /** the markup whose words are being typed: the editor stands in for them */
  typing: number | null;
  /** markups not on the revision shown are drawn faded */
  rev: number;
};

/** Every stored markup of the page (memoized: drawing a new shape doesn't redraw the rest). */
export const MarkupLayer = memo(function MarkupLayer({
  marks,
  W,
  H,
  k,
  fpu,
  edit,
  typing,
  rev,
}: LayerProps) {
  return (
    <>
      {marks.map(m =>
        m.id === typing && m.kind === "text" ? null : (
          <g key={m.id} opacity={m.rev === rev ? 1 : 0.55}>
            <Shape
              kind={m.kind}
              pts={edit?.get(m.id) ?? toPage(m.points, W, H)}
              color={m.color}
              style={m.style}
              tag={m.label}
              status={m.status}
              note={m.id === typing ? "" : m.note}
              k={k}
              W={W}
              H={H}
              fpu={fpu}
            />
          </g>
        )
      )}
    </>
  );
});
