import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Columns3, Download, ShieldCheck } from "lucide-react";
import { IconTool, TOOL_HEIGHT } from "./CommandBar";
import { COLUMNS, type GridColumn } from "./editing";
import type { TaskList } from "./model";

/** Readiness button with the count of open or blocked items. */
export function ReadinessButton({
  readiness,
  onOpen,
}: {
  readiness: TaskList["readiness"] | undefined;
  onOpen: () => void;
}) {
  const open =
    readiness?.records.filter(r => r.status !== "complete").length ?? 0;
  const blocked = Object.values(readiness?.byTask ?? {}).filter(
    s => s.blocked
  ).length;
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn(TOOL_HEIGHT, "gap-1.5 px-2")}
      onClick={onOpen}
    >
      <ShieldCheck className="size-4" />
      Readiness
      {open ? (
        <span
          className={cn(
            "num ml-1 rounded-sm px-1 text-xs",
            blocked
              ? "bg-[var(--ks-red-strong)] text-white"
              : "bg-[var(--ks-rule-soft)]"
          )}
        >
          {blocked ? `${blocked} blocked` : `${open} open`}
        </span>
      ) : null}
    </Button>
  );
}

/** Pick which grid columns show; Name always stays. */
export function ColumnPicker({
  columns,
  disabled,
  onChange,
}: {
  columns: GridColumn[];
  disabled: boolean;
  onChange: (next: GridColumn[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconTool label="Choose columns" disabled={disabled}>
          <Columns3 className="size-4" />
        </IconTool>
      </PopoverTrigger>
      <PopoverContent className="w-56">
        <h3 className="mb-2 text-xs font-semibold">Visible columns</h3>
        {COLUMNS.map(column => (
          <label
            key={column.key}
            className="flex min-h-11 items-center gap-3 text-xs"
          >
            <input
              type="checkbox"
              checked={columns.includes(column.key)}
              disabled={column.key === "name"}
              onChange={event =>
                onChange(
                  COLUMNS.filter(
                    c =>
                      c.key === "name" ||
                      (c.key === column.key
                        ? event.target.checked
                        : columns.includes(c.key))
                  ).map(c => c.key)
                )
              }
            />
            {column.label}
          </label>
        ))}
        <p className="text-xs text-muted-foreground">
          Remembered for your user in this browser.
        </p>
      </PopoverContent>
    </Popover>
  );
}

export type ExportKind =
  | "pdf-tabloid"
  | "pdf-letter"
  | "msproject"
  | "p6"
  | "planner"
  | "csv"
  | "json";

const EXPORTS: { kind: ExportKind; label: string; detail: string }[] = [
  {
    kind: "pdf-tabloid",
    label: "PDF, 11 x 17",
    detail:
      "Task table and Gantt chart as shown: filters, baseline and critical marking apply",
  },
  {
    kind: "pdf-letter",
    label: "PDF, Letter",
    detail: "The same sheet on 8.5 x 11, more pages",
  },
  {
    kind: "msproject",
    label: "MS Project (.xml, save as .mpp)",
    detail:
      "Open in MS Project, then File > Save As .mpp. WBS, links, lags, constraints, crews, baseline and calendar carry over",
  },
  {
    kind: "p6",
    label: "Primavera P6 (.xer) for Procore",
    detail:
      "Uploads to Procore's schedule tools and opens in P6. WBS, activity IDs, links, lags, constraints, progress, crews and calendar carry over",
  },
  {
    kind: "planner",
    label: "LibrePlan / Planner (.planner)",
    detail:
      "For LibrePlan's Import Project: WBS, dates, hours, milestones, links, start constraints and the calendar carry over",
  },
  {
    kind: "csv",
    label: "CSV for a spreadsheet",
    detail: "One row per task with dates, links, float and readiness",
  },
  {
    kind: "json",
    label: "JSON (full data)",
    detail: "Tasks, links, readiness records and the calendar",
  },
];

/** Export the schedule as PDF, MS Project XML, Primavera P6 XER, Planner (for LibrePlan), CSV or JSON. */
export function ExportMenu({
  disabled,
  pdfBusy,
  onExport,
}: {
  disabled: boolean;
  pdfBusy: boolean;
  onExport: (kind: ExportKind) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconTool label="Export" disabled={disabled}>
          <Download className="size-4" />
        </IconTool>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 space-y-1 p-2 text-[13px]">
        {EXPORTS.map(item => (
          <button
            key={item.kind}
            type="button"
            disabled={item.kind.startsWith("pdf") && pdfBusy}
            className="block w-full rounded px-2 py-2 text-left hover:bg-[var(--ks-surface)] disabled:opacity-50"
            onClick={() => onExport(item.kind)}
          >
            <span className="font-medium">{item.label}</span>
            <span className="block text-[12px] text-muted-foreground">
              {item.detail}
            </span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
