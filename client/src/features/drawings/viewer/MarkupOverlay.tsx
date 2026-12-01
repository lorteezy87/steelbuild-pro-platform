import type { ViewerCtx } from "./plugin";
/**
 * Sheet viewer (ported from SteelBuild app/viewer.jsx): a full-screen drawing viewer for every sheet in the job's
 * register. Renders the revision's PDF sharp at any zoom (a whole-page image plus, once the view settles, a sharp
 * render of just the visible area), falls back to the stored preview image, links callouts to the sheets and details
 * they reference (callouts.ts), searches the sheet's text and every sheet's, keeps markups and measurements, overlays
 * another revision, exports "PDF with markups", and hosts plugin tabs (plugin.ts).
 *
 * The view transform (k = screen px per page unit, tx/ty = page origin on screen) lives in a ref and is written
 * straight to the DOM, so panning never re-renders anything; the zoom level is committed to state once it settles
 * (stroke widths and tags follow it).
 */
import { type Area, type Link } from "./callouts";
import { MarkupLayer, Shape } from "./MarkupLayer";
import { fpuOf, handles, toPage, type P2, type Tool } from "./marks";
import type { ViewerPlugin } from "./plugin";
import { type Pending } from "./viewerShared";

export function MarkupOverlay({
  color,
  ctxFor,
  cur,
  draftShown,
  edit,
  flash,
  fpu,
  H,
  hi,
  hits,
  hover,
  k,
  label,
  links,
  marks,
  pending,
  plugins,
  ready,
  sel,
  selM,
  showHandles,
  stageT,
  svgRef,
  sw,
  W,
}: {
  color: string;
  ctxFor: (p: ViewerPlugin) => ViewerCtx;
  cur: { sheetId: number; rev: number; page: number };
  draftShown: { p: P2[]; kind: Tool } | null;
  edit: { id: number; pts: P2[] } | null;
  flash: Area | null;
  fpu: ReturnType<typeof fpuOf>;
  H: number;
  hi: number;
  hits: Area[];
  hover: number;
  k: number;
  label: string;
  links: Link<number>[];
  marks: {
    id: number;
    projectId: number;
    sheetId: number;
    rev: number;
    page: number;
    kind: string;
    points: [number, number][];
    color: string;
    note: string | null;
    label: string | null;
    createdBy: number | null;
    createdAt: Date;
    updatedAt: Date;
  }[];
  pending: Pending | null;
  plugins: ViewerPlugin[];
  ready: boolean;
  sel: number | null;
  selM: {
    id: number;
    projectId: number;
    sheetId: number;
    rev: number;
    page: number;
    kind: string;
    points: [number, number][];
    color: string;
    note: string | null;
    label: string | null;
    createdBy: number | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
  showHandles: boolean | null;
  stageT: string;
  svgRef: React.RefObject<SVGSVGElement | null>;
  sw: number;
  W: number;
}) {
  return (
    <svg
      ref={svgRef}
      aria-hidden="true"
      width={W || 1}
      height={H || 1}
      viewBox={`0 0 ${W || 1} ${H || 1}`}
      className="pointer-events-none absolute left-0 top-0 origin-top-left overflow-visible"
      style={{
        transform: stageT,
        visibility: ready ? "visible" : "hidden",
      }}
    >
      {ready && (
        <>
          {links.map((l, i) => (
            <rect
              key={"l" + i}
              x={l.x}
              y={l.y}
              width={l.w}
              height={l.h}
              rx={2 / k}
              fill={
                hover === i ? "rgba(232,89,12,0.22)" : "rgba(28,126,214,0.08)"
              }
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
            sel={sel}
            edit={edit}
            rev={cur.rev}
          />
          {showHandles &&
            selM &&
            handles(
              selM.kind,
              edit && edit.id === selM.id ? edit.pts : toPage(selM.points, W, H)
            ).map((h, i) => (
              <rect
                key={"hd" + i}
                x={h[0] - 5 / k}
                y={h[1] - 5 / k}
                width={10 / k}
                height={10 / k}
                fill="#ffffff"
                stroke="#E8590C"
                strokeWidth={1.5 / k}
              />
            ))}
          {draftShown && (
            <Shape
              kind={draftShown.kind}
              pts={draftShown.p}
              color={draftShown.kind.startsWith("plugin:") ? "#E8590C" : color}
              k={k}
              W={W}
              H={H}
              fpu={fpu}
              live
            />
          )}
          {pending && (
            <Shape
              kind={pending.kind}
              pts={pending.p}
              color={color}
              note={label || "…"}
              k={k}
              W={W}
              H={H}
              fpu={fpu}
              live
            />
          )}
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
      )}
    </svg>
  );
}
