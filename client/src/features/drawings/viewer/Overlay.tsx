import { type Area, type Link } from "./callouts";
import { markBounds } from "./hit";
import { MarkupLayer, Shape } from "./MarkupLayer";
import { bbox, handles, toPage, type Mark, type P2 } from "./marks";
import type { ViewerCtx, ViewerPlugin } from "./plugin";
import type { Snap } from "./snap";
import type { Draft, Typing } from "./types";

const PICK = "#1C7ED6";

/** Shows what the next point will land on: a square at an end, an X at a crossing, a triangle at a midpoint. */
function SnapMark({ snap: { p, kind }, k }: { snap: Snap; k: number }) {
  const r = 6 / k,
    [x, y] = p,
    d = {
      end: `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}z`,
      cross: `M${x - r} ${y - r}l${2 * r} ${2 * r}M${x + r} ${y - r}l${-2 * r} ${2 * r}`,
      mid: `M${x} ${y - r}l${r} ${1.8 * r}h${-2 * r}z`,
      line: `M${x - r} ${y - r}h${2 * r}l${-2 * r} ${2 * r}h${2 * r}z`,
    }[kind];
  return (
    <path
      data-snap={kind}
      d={d}
      fill="none"
      stroke="#D6336C"
      strokeWidth={2 / k}
    />
  );
}

/** Everything drawn over the sheet in page units: callout links, search hits, plugin layers, markups and the shape being drawn. */
export function ViewerOverlay({
  links,
  hover,
  k,
  hits,
  hi,
  plugins,
  ctxFor,
  marks,
  W,
  H,
  fpu,
  picked,
  edit,
  typing,
  rev,
  handleMark,
  draft,
  snap,
  flash,
  sw,
}: {
  links: Link<number>[];
  /** Index of the link under the pointer, or -1. */
  hover: number;
  /** Screen px per page unit: strokes are divided by it to stay the same width on screen. */
  k: number;
  hits: Area[];
  hi: number;
  plugins: ViewerPlugin[];
  ctxFor: (plugin: ViewerPlugin) => ViewerCtx;
  marks: Mark[];
  W: number;
  H: number;
  fpu: number | null;
  /** The selected markups on this page. */
  picked: Mark[];
  edit: Map<number, P2[]> | null;
  /** The words being typed, for a markup already saved or a new one. */
  typing: Typing | null;
  rev: number;
  /** The selected markup when its reshape handles are shown. */
  handleMark: Mark | null;
  /** The shape being drawn, with the pointer as its last point. */
  draft:
    | (Draft & { color: string; style: Mark["style"]; note?: string })
    | null;
  snap: Snap | null;
  flash: Area | null;
  sw: number;
}) {
  const box = draft && bbox(draft.p),
    touch = !!draft && draft.p[draft.p.length - 1][0] < draft.p[0][0];
  return (
    <>
      {links.map((l, i) => (
        <rect
          key={"l" + i}
          x={l.x}
          y={l.y}
          width={l.w}
          height={l.h}
          rx={2 / k}
          fill={hover === i ? "rgba(232,89,12,0.22)" : "rgba(28,126,214,0.08)"}
          stroke={hover === i ? "#E8590C" : "rgba(28,126,214,0.55)"}
          strokeWidth={(hover === i ? 2 : 1) / k}
        />
      ))}
      {hits.map((h, i) => (
        <rect
          key={"h" + i}
          x={h.x}
          y={h.y}
          width={h.w}
          height={h.h}
          fill={i === hi ? "rgba(245,196,0,0.45)" : "rgba(28,126,214,0.12)"}
          stroke={i === hi ? "#E0A100" : "none"}
          strokeWidth={2 / k}
        />
      ))}
      {plugins.map(
        p => p.overlay && <g key={"o" + p.id}>{p.overlay(ctxFor(p))}</g>
      )}
      <MarkupLayer
        marks={marks}
        W={W}
        H={H}
        k={k}
        fpu={fpu}
        edit={edit}
        typing={typing?.id ?? null}
        rev={rev}
      />
      {/* a new callout or cloud note while its words are typed */}
      {typing && typing.id == null && typing.kind !== "text" && (
        <Shape
          kind={typing.kind}
          pts={typing.pts}
          color={typing.color}
          style={typing.style}
          k={k}
          W={W}
          H={H}
          fpu={fpu}
          live
        />
      )}
      {picked.map(m => {
        const live = edit?.get(m.id),
          b = markBounds(
            live ? { ...m, points: live.map(p => [p[0] / W, p[1] / H]) } : m,
            W,
            H
          ),
          g = 5 / k;
        return (
          <rect
            key={"p" + m.id}
            data-picked={m.id}
            x={b.x - g}
            y={b.y - g}
            width={b.w + 2 * g}
            height={b.h + 2 * g}
            fill="none"
            stroke={PICK}
            strokeWidth={1.2 / k}
            strokeDasharray={`${4 / k} ${3 / k}`}
          />
        );
      })}
      {handleMark &&
        handles(
          handleMark.kind,
          edit?.get(handleMark.id) ?? toPage(handleMark.points, W, H)
        ).map((h, i) => (
          <rect
            key={"hd" + i}
            x={h[0] - 4.5 / k}
            y={h[1] - 4.5 / k}
            width={9 / k}
            height={9 / k}
            fill="#ffffff"
            stroke={PICK}
            strokeWidth={1.5 / k}
          />
        ))}
      {draft && box && (draft.kind === "select" || draft.kind === "zoom") ? (
        <rect
          x={box.x}
          y={box.y}
          width={box.w}
          height={box.h}
          fill={
            draft.kind === "select" && touch
              ? "rgba(47,158,68,0.12)"
              : "rgba(28,126,214,0.10)"
          }
          stroke={draft.kind === "select" && touch ? "#2F9E44" : PICK}
          strokeWidth={1.2 / k}
          strokeDasharray={
            draft.kind === "select" && touch ? `${5 / k} ${3 / k}` : undefined
          }
        />
      ) : (
        draft && (
          <Shape
            kind={draft.kind}
            pts={draft.p}
            color={draft.color}
            style={draft.style}
            note={draft.note}
            k={k}
            W={W}
            H={H}
            fpu={fpu}
            live
          />
        )
      )}
      {snap && <SnapMark snap={snap} k={k} />}
      {flash && (
        <rect
          x={flash.x}
          y={flash.y}
          width={flash.w}
          height={flash.h}
          fill="none"
          stroke="#E8590C"
          strokeWidth={4 / k}
          className="animate-pulse"
        />
      )}
      {/* a faint frame keeps the sheet edge visible under dark overlays */}
      <rect
        x={0}
        y={0}
        width={W}
        height={H}
        fill="none"
        stroke="rgba(0,0,0,0.15)"
        strokeWidth={sw / 2}
      />
    </>
  );
}
