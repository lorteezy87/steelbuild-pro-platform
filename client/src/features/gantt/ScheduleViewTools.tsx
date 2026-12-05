import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Crosshair,
  GitBranch,
  Layers,
  Minus,
  PanelRight,
  Plus,
  Scan,
  Tag,
} from "lucide-react";
import { BarGroup, IconTool, TOOL_HEIGHT, ToggleTool } from "./CommandBar";
import type { Zoom } from "./model";

const ZOOMS: Zoom[] = ["day", "week", "month"];

/** Flip an on/off view setting and keep it in this browser; returns the new value. */
export function keepToggle(key: string, current: boolean) {
  try {
    localStorage.setItem(key, current ? "off" : "on");
  } catch {
    /* not kept */
  }
  return !current;
}

/** The View and Show groups of the schedule command bar. */
export function ScheduleViewTools(p: {
  zoom: Zoom;
  onZoom: (zoom: Zoom) => void;
  onZoomStep: (direction: number) => void;
  onFit: () => void;
  onToday: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  critical: boolean;
  onCritical: () => void;
  baselineActive: boolean;
  showBaseline: boolean;
  onBaseline: () => void;
  showLinks: boolean;
  onLinks: () => void;
  showLabels: boolean;
  onLabels: () => void;
  inspector: boolean;
  wide: boolean;
  onInspector: () => void;
}) {
  return (
    <>
      <BarGroup label="View">
        <div className="inline-flex" aria-label="Timeline zoom">
          {ZOOMS.map(value => (
            <Button
              key={value}
              size="sm"
              variant={p.zoom === value ? "secondary" : "outline"}
              className={cn(
                TOOL_HEIGHT,
                "rounded-none px-2.5 first:rounded-l-md last:rounded-r-md",
                p.zoom === value &&
                  "border border-[var(--ks-accent)] bg-[var(--ks-accent-soft)] text-[var(--ks-accent-ink)]"
              )}
              aria-pressed={p.zoom === value}
              onClick={() => p.onZoom(value)}
            >
              {value[0].toUpperCase() + value.slice(1)}
            </Button>
          ))}
        </div>
        <IconTool label="Zoom out" onClick={() => p.onZoomStep(-1)}>
          <Minus className="size-4" />
        </IconTool>
        <IconTool label="Zoom in" onClick={() => p.onZoomStep(1)}>
          <Plus className="size-4" />
        </IconTool>
        <IconTool label="Fit the whole job" onClick={p.onFit}>
          <Scan className="size-4" />
        </IconTool>
        <IconTool label="Go to today" onClick={p.onToday}>
          <Crosshair className="size-4" />
        </IconTool>
        <IconTool label="Expand all summary rows" onClick={p.onExpandAll}>
          <ChevronsUpDown className="size-4" />
        </IconTool>
        <IconTool label="Collapse all summary rows" onClick={p.onCollapseAll}>
          <ChevronsDownUp className="size-4" />
        </IconTool>
      </BarGroup>
      <BarGroup label="Show">
        <ToggleTool pressed={p.critical} onClick={p.onCritical}>
          <GitBranch className="size-3.5" /> Critical
        </ToggleTool>
        <ToggleTool
          pressed={p.showBaseline}
          disabled={!p.baselineActive}
          data-hint={
            p.baselineActive
              ? "Compare against the active baseline"
              : "Save and activate a baseline in the Baselines tab"
          }
          onClick={p.onBaseline}
        >
          <Layers className="size-3.5" /> Baseline
        </ToggleTool>
        <ToggleTool
          pressed={p.showLinks}
          data-hint="Dependency lines between bars"
          onClick={p.onLinks}
        >
          <GitBranch className="size-3.5 rotate-90" /> Links
        </ToggleTool>
        <ToggleTool
          pressed={p.showLabels}
          data-hint="Task names beside the bars"
          onClick={p.onLabels}
        >
          <Tag className="size-3.5" /> Labels
        </ToggleTool>
        <ToggleTool
          pressed={p.inspector}
          data-hint={
            p.wide
              ? "Keep task details beside the timeline"
              : "Task details open beside the timeline on a wider screen"
          }
          onClick={p.onInspector}
        >
          <PanelRight className="size-3.5" /> Inspector
        </ToggleTool>
      </BarGroup>
    </>
  );
}
