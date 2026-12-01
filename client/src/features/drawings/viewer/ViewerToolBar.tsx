import type { Pt, ViewerCtx } from "./plugin";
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
import { cn } from "@/lib/utils";
import { Ruler } from "lucide-react";
import { type PrintedScale } from "./callouts";
import { MARK_COLORS, MARK_TOOLS, fpuOf, type Tool } from "./marks";
import type { ViewerPlugin } from "./plugin";
import { TOOL_ICONS, TB } from "./viewerShared";

export function ViewerToolBar({
  activePlugin,
  canMark,
  clearScale,
  color,
  fpu,
  md,
  otherRevs,
  pickTool,
  pluginTool,
  pluginToolOn,
  printed,
  saveScale,
  scaleRow,
  setColor,
  setOtherRevs,
  tool,
}: {
  activePlugin: ViewerPlugin | null;
  canMark: boolean;
  clearScale: () => Promise<void>;
  color: string;
  fpu: ReturnType<typeof fpuOf>;
  md:
    | {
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
        scales: {
          id: number;
          sheetId: number;
          rev: number;
          page: number;
          feetPerWidth: number;
          label: string | null;
          createdBy: number | null;
          updatedAt: Date;
        }[];
        canMark: boolean;
        canEdit: boolean;
        me: number;
      }
    | undefined;
  otherRevs: boolean;
  pickTool: (t: Tool) => void;
  pluginTool: {
    label: string;
    may: (v: ViewerCtx) => boolean;
    snap?: (v: ViewerCtx, p: Pt, from: Pt | null) => Pt;
    done: (v: ViewerCtx, a: Pt, b: Pt) => void;
  } | null;
  pluginToolOn: boolean;
  printed: PrintedScale[];
  saveScale: (feetPerUnit: number, lab: string) => Promise<void>;
  scaleRow: {
    id: number;
    sheetId: number;
    rev: number;
    page: number;
    feetPerWidth: number;
    label: string | null;
    createdBy: number | null;
    updatedAt: Date;
  } | null;
  setColor: React.Dispatch<React.SetStateAction<string>>;
  setOtherRevs: React.Dispatch<React.SetStateAction<boolean>>;
  tool: Tool;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Markup tools"
      className="flex flex-wrap items-center gap-1.5 border-b border-[var(--ks-graphite-3)] bg-[var(--ks-graphite-2)] px-2.5 py-1.5"
    >
      {MARK_TOOLS.filter(t => t.id === "pan" || canMark).map(t => {
        const Icon = TOOL_ICONS[t.id];
        return (
          <TB
            key={t.id}
            label={`${t.label} (${t.key})`}
            onClick={() => pickTool(t.id)}
            pressed={tool === t.id}
          >
            <Icon className="size-4" />
          </TB>
        );
      })}
      {activePlugin && pluginTool && (
        <TB
          label={pluginTool.label}
          onClick={() => pickTool(("plugin:" + activePlugin.id) as Tool)}
          pressed={tool === "plugin:" + activePlugin.id}
          disabled={!pluginToolOn}
        >
          <Ruler className="size-4" />
          <span>{pluginTool.label}</span>
        </TB>
      )}
      {canMark && (
        <span
          className="ml-1.5 flex gap-1"
          role="group"
          aria-label="Markup colour"
        >
          {MARK_COLORS.map(c => (
            <button
              key={c.hex}
              type="button"
              aria-label={c.label}
              title={c.label}
              aria-pressed={color === c.hex}
              onClick={() => setColor(c.hex)}
              className={cn(
                "size-[22px] rounded-full border-2",
                color === c.hex
                  ? "border-[var(--ks-rule-soft)]"
                  : "border-[var(--ks-graphite-3)]"
              )}
              style={{ background: c.hex }}
            />
          ))}
        </span>
      )}
      {md && !canMark && (
        <span className="text-[12px] text-[var(--ks-sidebar-muted)]">
          View only. Markups need drawing upload access on this job.
        </span>
      )}
      <label className="ml-2.5 flex cursor-pointer items-center gap-1.5 text-[12px] text-[var(--ks-sidebar-muted)]">
        <input
          type="checkbox"
          checked={otherRevs}
          onChange={e => setOtherRevs(e.target.checked)}
        />
        Markups from other revisions
      </label>
      <span className="num ml-auto flex flex-wrap items-center gap-1 text-[12px] text-[var(--ks-sidebar-muted)]">
        {fpu ? `Scale ${scaleRow?.label ?? ""}` : "No scale set"}
        {fpu && canMark && (
          <button
            type="button"
            onClick={() => void clearScale()}
            className="ml-1 font-sans text-[12px] font-semibold text-[var(--ks-sidebar-orange)] underline"
          >
            Clear
          </button>
        )}
        {!fpu &&
          canMark &&
          printed.slice(0, 3).map(sc => (
            <button
              key={sc.label}
              type="button"
              onClick={() => void saveScale(sc.fpu, sc.label + " (printed)")}
              className="ml-1.5 font-sans text-[12px] font-semibold text-[var(--ks-sidebar-orange)] underline"
            >
              Use {sc.label}
            </button>
          ))}
      </span>
    </div>
  );
}
